// Fine traffic impressions: tyre tread and boot prints stamped along paths
// in world XZ metres. The plan is pure data; bakeImpressions packs it into
// one u32 storage buffer (header, uniform cell grid, index list, stamps)
// that the ground shader evaluates per pixel (imprintWGSL). A JS mirror of
// the height function (sampleImpressions) serves previews and tests.
//
// Plan format (t51's traffic plan can supply it directly, see ROADS.md):
//   {tyres:[{points:[[x,z],...], width, softness, wetness, pattern, slip}],
//    feet:[{points:[[x,z],...], stride, footLength, softness, wetness}]}
// softness/wetness/slip: a number or one value per point (0..1). Order in the
// arrays is time order: later paths overwrite earlier ones where they cross.
import {roadHash} from './roadProfile.js';

const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};
function stretch(z,metres,seed) {
  const v=z/metres,i=Math.floor(v),t=smooth(0,1,v-i);
  return (1-t)*roadHash(i,seed)+t*roadHash(i+1,seed);
}
function hash2(i,j,seed) {
  return roadHash(Math.imul(i,0x1f123bb5)^Math.imul(j,0x5f356495),seed);
}
function noise2(x,z,seed) {
  const i=Math.floor(x),j=Math.floor(z),u=smooth(0,1,x-i),v=smooth(0,1,z-j);
  const a=hash2(i,j,seed),b=hash2(i+1,j,seed),c=hash2(i,j+1,seed),d=hash2(i+1,j+1,seed);
  return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v;
}

// ---------------------------------------------------------------------------
// Provisional traffic plan: wheel lines on the existing profile's wheel paths
// (several passes, slightly offset), a walking line on one side of the bed and
// a few crossings. Replaced by road.traffic() when the road publishes one.
function roadEdges(road,extent) {
  if(road?.inspectNetwork) {
    const net=road.inspectNetwork(()=>0);
    return net.edges.map(e=>{
      const info=road.pointAt(e.id,0);
      return {points:e.points,width:e.width,offset:info.station-info.along};
    });
  }
  if(road?.inspect) {
    // The analytic road's station is world z; extend past the patch.
    const span=extent+12, n=Math.ceil(span/.5);
    const points=Array.from({length:n+1},(_,i)=>{const z=-span/2+span*i/n;return [road.centerX(z),z];});
    return [{points,width:road.width??3,offset:null}];
  }
  return [];
}
function resample(points,step) {
  const out=[];let station=0;
  for(let i=1;i<points.length;i++) {
    const [ax,az]=points[i-1],[bx,bz]=points[i],len=Math.hypot(bx-ax,bz-az);
    if(!len) continue;
    const n=Math.max(1,Math.ceil(len/step));
    for(let k=out.length?1:0;k<=n;k++) {
      const t=k/n;out.push({x:ax+(bx-ax)*t,z:az+(bz-az)*t,s:station+len*t,tx:(bx-ax)/len,tz:(bz-az)/len});
    }
    station+=len;
  }
  return out;
}
function wheelCentres(seed,station,width,profile) {
  if(profile==='graded') {
    const sweep=stretch(station,8.4,seed+291)-.5, gauge=.80+.12*(stretch(station,11.2,seed+37)-.5);
    const scale=width/3;
    return [(-gauge+.25*sweep)*scale,(gauge+.25*sweep)*scale];
  }
  const widthScale=Math.min(1,width*.5/1.5);
  const drift=(stretch(station,5.6,seed+291)-.5)*.49*widthScale;
  const gauge=(.80+.13*(stretch(station,10.2,seed+37)-.5))*widthScale;
  return [drift-gauge,drift+gauge];
}

export function planProvisionalTraffic(road,{seed=1729,extent=30}={}) {
  const plan={tyres:[],feet:[]};
  if(!road) return plan;
  const profile=road.profile??'woodland', roadSeed=road.seed??seed;
  const edges=roadEdges(road,extent);
  edges.forEach((edge,e)=>{
    const line=resample(edge.points,.25);
    if(line.length<2) return;
    const stationOf=p=>edge.offset===null ? p.z : edge.offset+p.s;
    // Lowness of the bed and a broad soft/wet field set mud vs firm ground.
    const ground=line.map(p=>{
      const lane=road.sample(p.x,p.z);
      const wetField=.62*noise2(p.x*.21,p.z*.21,seed+e*7+911)+.38*noise2(p.x*.67,p.z*.67,seed+e*7+917);
      const low=clamp(-(lane.heightOffset??0)/.09);
      return {wet:clamp(1.35*(wetField-.36)+.45*low),firm:noise2(p.x*.35,p.z*.35,seed+e*7+933)};
    });
    const passes=[
      {width:.31,pattern:0,shift:.0,amount:1.0},
      {width:.37,pattern:1,shift:.07,amount:.85},
      {width:.27,pattern:0,shift:-.06,amount:.9}];
    passes.forEach((pass,k)=>{
      const salt=seed+e*131+k*17;
      for(const wheel of [0,1]) {
        const points=[],softness=[],wetness=[],slip=[];
        line.forEach((p,i)=>{
          const station=stationOf(p);
          const lat=wheelCentres(roadSeed,station,edge.width,profile)[wheel]+
            pass.shift+.05*(stretch(station,3.7,salt+wheel)-.5);
          // Lateral normal follows the road sign convention (uz,-ux).
          points.push([p.x+lat*p.tz,p.z-lat*p.tx]);
          const g=ground[i];
          // Passes are erased or never printed over firm stretches.
          const presence=smooth(.22,.48,stretch(station,2.9,salt+5)*.7+.3*pass.amount);
          const soft=clamp(.34+.75*g.wet-.38*g.firm+.30*(stretch(station,1.3,salt+9)-.5));
          softness.push(presence*soft);
          wetness.push(g.wet);
          slip.push(smooth(.78,.93,stretch(station,4.3,salt+3)));
        });
        // Fade the ends of an edge so open-ended roads do not cut off sharply.
        const n=points.length;
        for(let i=0;i<n;i++) softness[i]*=smooth(0,4,Math.min(i,n-1-i));
        plan.tyres.push({points,width:pass.width,softness,wetness,slip,pattern:pass.pattern});
      }
    });
    // A walker keeps to one side of the bed; a second one in the wheel path.
    for(const [side,offsetSalt] of [[1,0],[-1,1]]) {
      if(offsetSalt===1 && e%2) continue;
      const points=[],softness=[],wetness=[];
      line.forEach((p,i)=>{
        const station=stationOf(p);
        const lat=offsetSalt ? wheelCentres(roadSeed,station,edge.width,profile)[side<0?0:1]+.2
          : side*(edge.width*.5-.42+.16*(stretch(station,4.1,seed+e*3+71)-.5));
        points.push([p.x+lat*p.tz,p.z-lat*p.tx]);
        softness.push(clamp(.38+.7*ground[i].wet-.3*ground[i].firm));
        wetness.push(ground[i].wet);
      });
      const n=points.length;
      for(let i=0;i<n;i++) softness[i]*=smooth(0,3,Math.min(i,n-1-i));
      plan.feet.push({points,stride:offsetSalt?.74:.79,footLength:offsetSalt?.285:.300,softness,wetness});
    }
    // Two crossings at fixed fractions of the edge.
    for(const f of [.33,.71]) {
      const i=Math.floor(f*(line.length-1)),p=line[i],half=edge.width*.5+.6;
      const ang=.35*(roadHash(e*31+Math.round(f*100),seed)-.5);
      const cx=p.tz*Math.cos(ang)+p.tx*Math.sin(ang),cz=-p.tx*Math.cos(ang)+p.tz*Math.sin(ang);
      const points=[[p.x-cx*half,p.z-cz*half],[p.x+cx*half,p.z+cz*half]];
      const g=ground[i];
      plan.feet.push({points,stride:.76,footLength:.29,softness:clamp(.3+.7*g.wet),wetness:g.wet});
    }
  });
  return plan;
}

// Traffic from the road's own plan (t51 roadTraffic.js trafficPlan): every
// wheel line carries 2-3 passes of different tyres, slightly offset; the
// walking line, a second walker and crossings carry boot prints. Standing
// pools belong to the road (t51); the optional puddle stamps (puddles:true)
// only serve roads without them.
function lineFrames(points) {
  return points.map((p,i)=>{
    const a=points[Math.max(0,i-1)],b=points[Math.min(points.length-1,i+1)];
    const dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz)||1;
    return {x:p[0],z:p[1],tx:dx/l,tz:dz/l};
  });
}
function wetnessAt(road,x,z,seed) {
  const lane=road.sample?.(x,z)??{};
  const field=.62*noise2(x*.19,z*.19,seed+911)+.38*noise2(x*.61,z*.61,seed+917);
  return clamp(1.5*(field-.40)+.55*(lane.damp??0));
}
export function planTraffic(road,{seed=1729,extent=30,heightAt=null,puddles=false}={}) {
  if(!road?.trafficPlan) return planProvisionalTraffic(road,{seed,extent});
  const half=extent*.5+2;
  const source=road.trafficPlan({minX:-half,minZ:-half,maxX:half,maxZ:half});
  const plan={tyres:[],feet:[],puddles:[]};
  const passes=[
    {scale:1.00,pattern:0,shift:0,cut:.30},
    {scale:1.22,pattern:1,shift:.065,cut:.46},
    {scale:.90,pattern:0,shift:-.05,cut:.40}];
  source.tyres.forEach((line,t)=>{
    const frames=lineFrames(line.points), n=frames.length;
    const sideSign=line.side??1, salt0=seed+Math.imul(t+1,7919);
    const wet=frames.map(f=>wetnessAt(road,f.x,f.z,seed));
    // The same vehicle's two wheels share each pass: salt on the way, not the side.
    const way=[...String(line.wayId??t)].reduce((h,c)=>Math.imul(h^c.charCodeAt(0),16777619),2166136261)>>>0;
    const arc=[0];
    for(let i=1;i<n;i++) arc.push(arc[i-1]+Math.hypot(frames[i].x-frames[i-1].x,frames[i].z-frames[i-1].z));
    const total=arc[n-1];
    passes.forEach((pass,k)=>{
      const salt=(way+k*104729)%1000003;
      const points=[],softness=[],wetness=[],slip=[];
      // Where a span starts or stops (a branch leaving a through arm), each
      // pass thins out over its own distance instead of ending on one line.
      const r=x=>noise2(x,k*3.7,salt+t*13);
      const inLen=.45+.9*r(.3), outLen=.45+.9*r(5.1), inAt=.25*r(9.4), outAt=.25*r(13.2);
      frames.forEach((f,i)=>{
        const station=line.stations?.[i]??i*.45;
        const lat=sideSign*pass.shift+.035*(stretch(station,3.3,salt+1)-.5);
        points.push([f.x+lat*f.tz,f.z-lat*f.tx]);
        const base=(line.softnesses?.[i]??line.softness??.5)*(line.strengths?.[i]??1);
        // Later passes are broken where firm ground did not take a print.
        const presence=k ? smooth(pass.cut,pass.cut+.22,stretch(station,2.7,salt+5)) : 1;
        const ends=smooth(inAt,inAt+inLen,arc[i])*smooth(outAt,outAt+outLen,total-arc[i]);
        softness.push(ends*presence*clamp(.22+.85*base+.35*wet[i]+.22*(stretch(station,1.4,salt+9)-.5)));
        wetness.push(wet[i]);
        slip.push(smooth(.80,.94,stretch(station,4.6,salt+3)));
      });
      plan.tyres.push({points,width:(line.width??.29)*pass.scale,softness,wetness,slip,pattern:pass.pattern,wayId:line.wayId});
    });
    // Puddles: the lowest soft, wet sections of a wheel channel hold water.
    if(!heightAt || !puddles) return;
    const y=frames.map(f=>heightAt(f.x,f.z));
    for(let i=3;i<n-3;i++) {
      let lowest=true;
      for(let j=Math.max(0,i-5);j<=Math.min(n-1,i+5);j++) if(y[j]<y[i]) {lowest=false;break;}
      if(!lowest || wet[i]<.45) continue;
      const level=y[i]+.012+.03*smooth(.45,.9,wet[i]);
      let a=i,b=i;
      while(a>0 && y[a-1]<level && i-a<7) a--;
      while(b<n-1 && y[b+1]<level && b-i<7) b++;
      const p=frames[a],q=frames[b],cx=(p.x+q.x)/2,cz=(p.z+q.z)/2;
      const dx=q.x-p.x,dz=q.z-p.z,l=Math.hypot(dx,dz);
      const dir=l>1e-3?[dx/l,dz/l]:[frames[i].tx,frames[i].tz];
      plan.puddles.push({center:[cx,cz],dir,length:l+.9,width:.62,level});
    }
  });
  source.feet.forEach((line,f)=>{
    const frames=lineFrames(line.points);
    const soft=frames.map((p,i)=>clamp(.3+.7*(line.softnesses?.[i]??.5)+.3*wetnessAt(road,p.x,p.z,seed)));
    plan.feet.push({points:line.points,stride:line.stride??.72,footLength:.295,
      softness:soft,wetness:frames.map(p=>wetnessAt(road,p.x,p.z,seed))});
    // A second, brief walker returns along the outer verge beyond the right
    // wheel channel over part of the way only.
    if(f===0 && line.points.length>8) {
      const n=frames.length,from=Math.floor(n*.30),to=Math.floor(n*.62);
      const back=frames.map((p,i)=>{
        const lat=1.62+.12*(stretch(i*.45,4.1,seed+71)-.5);
        return [p.x+lat*p.tz,p.z-lat*p.tx];
      }).reverse();
      const window=frames.map((_,i)=>smooth(from,from+3,i)*(1-smooth(to-3,to,i))).reverse();
      plan.feet.push({points:back,stride:.78,footLength:.275,softness:soft.slice().reverse().map((v,i)=>v*.9*window[i]),
        wetness:frames.map(p=>wetnessAt(road,p.x,p.z,seed)).reverse()});
    }
  });
  // Crossings: one walker steps across each way at a fixed fraction.
  const ways=new Map();
  for(const line of source.tyres) if(!ways.has(line.wayId)) ways.set(line.wayId,line);
  [...ways.values()].forEach((line,w)=>{
    const lineLength=line.points.length*.45;
    for(const frac of lineLength>40 ? [.37,.74] : [.37]) {
      const frames=lineFrames(line.points), i=Math.floor(frac*(frames.length-1)), p=frames[i];
      if(!p || frames.length<6) continue;
      const side=line.side??1, centre=[p.x-side*.82*p.tz,p.z+side*.82*p.tx];
      const ang=.4*(roadHash(w*31+Math.round(frac*100),seed)-.5), half=2.4;
      const cx=p.tz*Math.cos(ang)+p.tx*Math.sin(ang),cz=-p.tx*Math.cos(ang)+p.tz*Math.sin(ang);
      const wet=wetnessAt(road,centre[0],centre[1],seed);
      plan.feet.push({points:[[centre[0]-cx*half,centre[1]-cz*half],[centre[0]+cx*half,centre[1]+cz*half]],
        stride:.74+.06*roadHash(w,seed+3),footLength:.28+.03*roadHash(w,seed+4),softness:clamp(.45+.5*wet),wetness:wet});
    }
  });
  return plan;
}

// ---------------------------------------------------------------------------
// Packing. Words: header [ox, oz, invCell, dimX, dimZ, indexBase, primBase,
// count, maxSteps, pomFar, shadowFar, 0], one word per cell (start<<8 |
// count), the index list, then ten words per stamp:
//   tyre:   ax az bx bz station halfWidth packed(soft a,b, wet a,b) flags tStart tEnd
//   boot:   cx cz fx fz length side packed(soft,wet,partial,seed) flags 0 0
//   puddle: cx cz dx dz halfLength halfWidth level flags 0 0
// flags: bits 0-1 kind (0 tyre, 1 boot, 2 puddle), 2-3 tread pattern, 8-15 slip.
// A polyline's segments partition space along the bisectors of its joints
// (tStart/tEnd: along-offset per metre across), so every point belongs to
// exactly one segment of a path and the tread station is continuous.
const HEADER=12, STAMP=10;
export const IMPRINT_QUALITY={maxSteps:8,pomFar:4.5,shadowFar:4};
const unorm8=x=>Math.round(clamp(x)*255);
const valueAt=(v,i)=>Array.isArray(v) ? v[Math.min(i,v.length-1)] : (v??.5);

function tyreStamps(path,stamps) {
  const pts=path.points, hw=(path.width??.32)*.5, segs=[];
  let station=0;
  for(let i=1;i<pts.length;i++) {
    const [ax,az]=pts[i-1],[bx,bz]=pts[i],len=Math.hypot(bx-ax,bz-az);
    if(len<1e-4) continue;
    segs.push({i,ax,az,bx,bz,len,dx:(bx-ax)/len,dz:(bz-az)/len,station});
    station+=len;
  }
  const offset=(d1,d2)=>{
    // Along-offset per metre across where the joint's bisector cuts d1's frame.
    let mx=d1[0]+d2[0],mz=d1[1]+d2[1];const l=Math.hypot(mx,mz);
    if(l<1e-3) return 0;mx/=l;mz/=l;
    const nx=d1[1],nz=-d1[0],den=d1[0]*mx+d1[1]*mz;
    return -(nx*mx+nz*mz)/den;
  };
  segs.forEach((g,k)=>{
    const sa=valueAt(path.softness,g.i-1),sb=valueAt(path.softness,g.i);
    if(sa<.02 && sb<.02) return;
    const d=[g.dx,g.dz],prev=segs[k-1],next=segs[k+1];
    const tS=prev?startCut(prev,g):0, tEnd=next?offset(d,[next.dx,next.dz]):0;
    const packed=unorm8(sa)|unorm8(sb)<<8|unorm8(valueAt(path.wetness,g.i-1))<<16|unorm8(valueAt(path.wetness,g.i))<<24;
    stamps.push({kind:0,words:[g.ax,g.az,g.bx,g.bz,g.station,hw],packed,extra:[tS,tEnd],
      flags:((path.pattern??0)&3)<<2|unorm8(valueAt(path.slip,g.i)??0)<<8,
      reach:hw*1.5+.05,box:[Math.min(g.ax,g.bx),Math.min(g.az,g.bz),Math.max(g.ax,g.bx),Math.max(g.az,g.bz)]});
  });
}
// The joint bisector at segment g's start, as along-offset per metre across
// in g's own frame (along = across * t on the cut).
function startCut(prev,g) {
  let mx=prev.dx+g.dx,mz=prev.dz+g.dz;const l=Math.hypot(mx,mz);
  if(l<1e-3) return 0;mx/=l;mz/=l;
  const nx=g.dz,nz=-g.dx,den=g.dx*mx+g.dz*mz;
  return -(nx*mx+nz*mz)/den;
}
function bootStamps(path,stamps,seed,index,heightAt) {
  const line=resample(path.points,.02);
  if(line.length<2) return;
  const total=line.at(-1).s, stride=path.stride??.78, L0=path.footLength??.29;
  let k=0;
  // Gait varies: step length drifts with pace, the step width and toe-out
  // per step; a few steps are partial, faint or double where weight shifted.
  let s=.15+.2*roadHash(index,seed);
  for(;s<total-.1;k++) {
    const pace=1+.07*(stretch(s,3.1,seed+index*17)-.5)*2;
    s+=stride*pace*(1+.04*(roadHash(k*13+index*977,seed+12)-.5));
    if(s>=total-.1) break;
    const r=roadHash(k*7+index*1013,seed+5);
    const at=s;
    let i=Math.min(line.length-1,Math.max(0,Math.round(at/.02)));
    const p=line[i], side=k%2 ? 1 : -1;
    // Left foot (side -1) to the left of travel; slight toe-out.
    const toe=side*(.10+.06*(roadHash(k*7+index*1013,seed+7)-.5));
    const c=Math.cos(toe),sn=Math.sin(toe);
    const fx=p.tx*c+p.tz*sn, fz=p.tz*c-p.tx*sn;
    const nx=p.tz,nz=-p.tx; // right-hand normal
    const lat=side*(.075+.02*(roadHash(k*7+index*1013,seed+8)-.5));
    const cx=p.x+nx*lat, cz=p.z+nz*lat;
    const len=Math.hypot(fx,fz);
    const frac=i/(line.length-1);
    const soft=valueAt(path.softness,Math.round(frac*((Array.isArray(path.softness)?path.softness.length:1)-1)));
    const wet=valueAt(path.wetness,Math.round(frac*((Array.isArray(path.wetness)?path.wetness.length:1)-1)));
    if(soft<.03) continue;
    // Walkers step on level footing, not on a rut wall or bank: try small
    // sideways shifts and skip the step where all are steeper than 12 deg.
    let px=cx,pz=cz;
    if(heightAt) {
      const e=.13, slope=(x,z)=>Math.hypot(heightAt(x+e,z)-heightAt(x-e,z),heightAt(x,z+e)-heightAt(x,z-e))/(2*e);
      let best=Infinity;
      for(const shift of [0,.07,-.07,.14,-.14,.22,-.22]) {
        const qx=cx+nx*shift,qz=cz+nz*shift,g=slope(qx,qz)+.15*Math.abs(shift);
        if(g<best) {best=g;px=qx;pz=qz;}
      }
      if(best>.21) continue;
    }
    // 0 full, 1 heel only, 2 forefoot only, 3 faint.
    const partial=r<.10 ? 1 : r<.18 ? 2 : r<.26 ? 3 : 0;
    const L=L0*(.97+.06*roadHash(index,seed+9));
    // Soft patches decide depth; a walker's own weight shifts vary it.
    const load=soft*(.8+.4*roadHash(k*5+index*31,seed+13));
    stamps.push({kind:1,words:[px,pz,fx/len,fz/len,L,side],
      packed:unorm8(load)|unorm8(wet)<<8|partial<<16|Math.floor(255*Math.max(0,(roadHash(k*3+index*71,seed+11)-.4)/.6))<<24,
      flags:1,extra:[0,0],reach:L*.65,box:[px,pz,px,pz]});
  }
}

function puddleStamps(puddles,stamps) {
  for(const p of puddles??[]) {
    const [cx,cz]=p.center,[dx,dz]=p.dir,hl=p.length*.5,hw=p.width*.5;
    stamps.push({kind:2,words:[cx,cz,dx,dz,hl,hw],level:p.level,flags:2,extra:[0,0],reach:Math.max(hl,hw),box:[cx,cz,cx,cz]});
  }
}
export function bakeImpressions(plan,{seed=1729,cell=.25,margin=.22,heightAt=null,quality=IMPRINT_QUALITY}={}) {
  const stamps=[];
  for(const path of plan?.tyres??[]) tyreStamps(path,stamps);
  (plan?.feet??[]).forEach((path,i)=>bootStamps(path,stamps,seed,i,heightAt));
  puddleStamps(plan?.puddles,stamps);
  const q={...IMPRINT_QUALITY,...quality};
  if(!stamps.length) {
    const empty=new Uint32Array(HEADER),f=new Float32Array(empty.buffer);
    f[2]=1;return {words:empty,stamps:0,cells:0};
  }
  let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity;
  for(const s of stamps) {
    const r=s.reach+margin;
    x0=Math.min(x0,s.box[0]-r);z0=Math.min(z0,s.box[1]-r);x1=Math.max(x1,s.box[2]+r);z1=Math.max(z1,s.box[3]+r);
  }
  const dimX=Math.ceil((x1-x0)/cell)+1, dimZ=Math.ceil((z1-z0)/cell)+1;
  const lists=Array.from({length:dimX*dimZ},()=>null);
  stamps.forEach((s,id)=>{
    const r=s.reach+margin;
    const i0=Math.floor((s.box[0]-r-x0)/cell),i1=Math.floor((s.box[2]+r-x0)/cell);
    const j0=Math.floor((s.box[1]-r-z0)/cell),j1=Math.floor((s.box[3]+r-z0)/cell);
    for(let j=j0;j<=j1;j++) for(let i=i0;i<=i1;i++) {
      const cx=x0+(i+.5)*cell,cz=z0+(j+.5)*cell;
      let d;
      if(s.kind===0) {
        const [ax,az,bx,bz]=s.words,dx=bx-ax,dz=bz-az,l2=dx*dx+dz*dz;
        const t=clamp(((cx-ax)*dx+(cz-az)*dz)/l2);
        d=Math.hypot(cx-ax-t*dx,cz-az-t*dz);
      } else d=Math.hypot(cx-s.words[0],cz-s.words[1]);
      if(d>r+cell*.7072) continue;
      (lists[i+j*dimX]??=[]).push(id);
    }
  });
  let indexCount=0;
  for(const l of lists) if(l) indexCount+=Math.min(255,l.length);
  const indexBase=HEADER+dimX*dimZ, primBase=indexBase+indexCount;
  const words=new Uint32Array(primBase+stamps.length*STAMP), f=new Float32Array(words.buffer);
  f[0]=x0;f[1]=z0;f[2]=1/cell;words[3]=dimX;words[4]=dimZ;words[5]=indexBase;words[6]=primBase;words[7]=stamps.length;
  f[8]=q.maxSteps;f[9]=q.pomFar;f[10]=q.shadowFar;
  let at=0,maxList=0;
  lists.forEach((l,k)=>{
    if(!l) return;
    const n=Math.min(255,l.length);maxList=Math.max(maxList,l.length);
    words[HEADER+k]=at<<8|n;
    for(let q=0;q<n;q++) words[indexBase+at+q]=l[q];
    at+=n;
  });
  stamps.forEach((s,id)=>{
    const o=primBase+id*STAMP;
    for(let q=0;q<6;q++) f[o+q]=s.words[q];
    if(s.kind===2) f[o+6]=s.level; else words[o+6]=s.packed>>>0;
    words[o+7]=s.flags>>>0;f[o+8]=s.extra[0];f[o+9]=s.extra[1];
  });
  return {words,stamps:stamps.length,cells:dimX*dimZ,maxList,tyres:stamps.filter(s=>s.kind===0).length,
    boots:stamps.filter(s=>s.kind===1).length,puddles:stamps.filter(s=>s.kind===2).length};
}

// ---------------------------------------------------------------------------
// Height functions mirrored line by line in the WGSL below.
const fract=x=>x-Math.floor(x);
// Hash without Sine, after David Hoskins (MIT License).
function hashP(x,z) {
  let qx=fract(x*.1031),qz=fract(z*.1031),qy=fract((x+z)*.0973);
  const d=qx*(qy+33.33)+qz*(qx+33.33)+qy*(qz+33.33);
  qx+=d;qy+=d;qz+=d;
  return fract((qx+qy)*qz);
}
function vnoise(x,z) {
  const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz;
  const ux=fx*fx*(3-2*fx),uz=fz*fz*(3-2*fz);
  const a=hashP(ix,iz),b=hashP(ix+1,iz),c=hashP(ix,iz+1),d=hashP(ix+1,iz+1);
  return a+(b-a)*ux+(c-a)*uz+(a-b-c+d)*ux*uz;
}
function bars(phase,duty,e) {
  const t=Math.abs(fract(phase)-.5)*2;
  return 1-smooth(duty-e,duty+e,t);
}
function treadLugs(s,u,hw,pattern,e) {
  const au=Math.abs(u), half=u<0 ? .5 : 0;
  if(pattern===1) {
    const p=.06, phase=s/p+half+au*hw/p*.85;
    return bars(phase,.42,e*1.4)*smooth(.06,.12,au)*(1-smooth(.90,.98,au));
  }
  const p=.046;
  const centre=bars(s/p+half+.55*au*hw/p,.50,e)*smooth(.05,.10,au)*(1-smooth(.40,.45,au));
  const shoulder=bars(s/p+half+.25+.2*au*hw/p,.58,e)*smooth(.50,.55,au)*(1-smooth(.90,.97,au));
  const sipe=1-.6*bars(s/p+half+.5+.55*au*hw/p,.10,e*2)*smooth(.1,.4,au);
  return Math.max(centre,shoulder)*sipe;
}
const SOLE_X=[-.44,-.30,-.17,-.05,.07,.19,.31,.40];
const SOLE_W=[.118,.132,.127,.113,.150,.180,.176,.150];
const SOLE_C=[-.006,-.008,-.010,-.006,.010,.020,.022,.030];
function soleCurve(x,v) {
  if(x<=SOLE_X[0]) return v[0];
  for(let i=1;i<SOLE_X.length;i++) if(x<SOLE_X[i]) return v[i-1]+(v[i]-v[i-1])*smooth(SOLE_X[i-1],SOLE_X[i],x);
  return v.at(-1);
}
export function bootSole(x,y) {
  const roundT=Math.sqrt(Math.max(0,1-(Math.max(0,x-.36)/.14)**2));
  const roundH=Math.sqrt(Math.max(0,1-(Math.max(0,-.40-x)/.10)**2));
  const half=soleCurve(x,SOLE_W)*roundT*roundH;
  return Math.max(Math.abs(y-soleCurve(x,SOLE_C))-half,Math.abs(x)-.5);
}
function bootLugs(a,b,xL,dEdge,e) {
  const ab=Math.abs(b);
  const fore=bars((a-.9*ab)/.021,.56,e)*bars((ab+.35*a)/.019,.70,e)*smooth(-.03,0,xL);
  const heel=bars(a/.019,.58,e)*bars(b/.021+.25,.72,e)*(1-smooth(-.23,-.19,xL));
  const rim=(1-smooth(-.011,-.007,dEdge))*bars(a/.018+.5,.62,e);
  return Math.max(Math.max(fore,heel),rim);
}
// Front-to-back over-compositing: newest stamps first, each covering the
// older surface by its contact mask m; rims sit on whatever is older.
export function sampleImpressions(words,x,z,footprint=.002) {
  const f=new Float32Array(words.buffer,words.byteOffset,words.length);
  const acc={h:0,floor:0,contact:0,wet:0,T:1};
  if(!words[7]) return acc;
  const ci=Math.floor((x-f[0])*f[2]),cj=Math.floor((z-f[1])*f[2]);
  if(ci<0||cj<0||ci>=words[3]||cj>=words[4]) return acc;
  const cell=words[HEADER+ci+cj*words[3]],start=cell>>>8,count=cell&255;
  const crisp=.35*(vnoise(x*1.3,z*1.3)-.5);
  for(let q=count-1;q>=0 && acc.T>.01;q--) stampHeight(words,f,words[6]+words[words[5]+start+q]*STAMP,x,z,footprint,crisp,acc);
  return acc;
}
function compose(acc,h,floor,m,rim,soft,wet) {
  acc.h+=acc.T*(m*h+(1-m)*rim);acc.floor+=acc.T*m*floor;
  acc.contact+=acc.T*m*soft;acc.wet+=acc.T*m*wet;acc.T*=1-m;
}
function stampHeight(words,f,o,x,z,fp,crisp,acc) {
  const flags=words[o+7], kind=flags&3, packed=words[o+6];
  if(kind===2) return;
  if(kind===0) {
    const ax=f[o],az=f[o+1],bx=f[o+2],bz=f[o+3],hw=f[o+5];
    const dx=bx-ax,dz=bz-az,len=Math.hypot(dx,dz),ux=dx/len,uz=dz/len;
    const rx=x-ax,rz=z-az,along=rx*ux+rz*uz,across=rx*uz-rz*ux;
    const tS=f[o+8],tE=f[o+9];
    if(along<across*tS || along>=len+across*tE || Math.abs(across)>hw*1.5) return;
    const t=clamp(along/len);
    const station=f[o+4]+along-across*(tS+(tE-tS)*t);
    const soft=((packed&255)*(1-t)+((packed>>>8)&255)*t)/255;
    const wet=(((packed>>>16)&255)*(1-t)+((packed>>>24)&255)*t)/255;
    const slip=((flags>>>8)&255)/255, pattern=(flags>>>2)&3;
    const edge=Math.abs(Math.abs(across)/hw-1)<.3;
    const u=across/hw+(edge?.07*(vnoise(x*31,z*31)-.5):0);
    // A pass fades in and out raggedly; where it is absent, older passes show through.
    const au=Math.abs(u), presence=smooth(.02,.30,soft+.12*(vnoise(x*11,z*11)-.5));
    const depth=(.002+.022*soft*soft)*presence;
    const e=clamp(fp/.046*.8,.04,.5), detail=1-smooth(.25,.55,fp/.046);
    // Lugs break up on firmer, drier patches; slips smear them along travel.
    const crispness=smooth(.18,.55,soft+crisp);
    let lugs=.45*slip;
    if(detail>0) lugs+=treadLugs(station,u,hw,pattern,e)*(1-slip);
    const lugDepth=(.0015+.0065*soft)*crispness*detail*presence;
    const floor=-depth*(1-.35*smooth(.6,1,au));
    const h=floor-lugDepth*lugs;
    const m=(1-smooth(.86,1,au))*presence;
    const rim=au>.86 ? .30*depth*smooth(.2,.6,soft)*Math.exp(-(((au-1.12)/.15)**2))*(.5+vnoise(x*9,z*9)) : 0;
    compose(acc,h,floor,m,rim,soft*presence,wet*presence);
    return;
  }
  const cx=f[o],cz=f[o+1],fx=f[o+2],fz=f[o+3],L=f[o+4],side=f[o+5];
  const rx=x-cx,rz=z-cz,a=rx*fx+rz*fz,b=(rx*fz-rz*fx)*-side;
  if(Math.abs(a)>L*.62||Math.abs(b)>L*.30) return;
  const soft=(packed&255)/255,wet=((packed>>>8)&255)/255,partial=(packed>>>16)&255;
  const xL=a/L,yL=b/L;
  const sole=bootSole(xL,yL)*L;
  const d=sole+(Math.abs(sole)<.006?.002*(vnoise(x*70,z*70)-.5):0);
  // Older prints slump: softer walls, filled lugs, shallower floor.
  const age=(packed>>>24)/255;
  const e=Math.max(.0025+.007*age,fp*.7);
  const m=1-smooth(-e,e,d+e*.6);
  let keep=1;
  if(partial===1) keep=1-smooth(-.14,0,xL);
  if(partial===2) keep=smooth(-.24,-.08,xL);
  const depth=(.0015+.012*soft)*(partial===3?.4:1)*keep*(1-.35*age);
  const prof=1+.25*(1-smooth(-.48,-.30,xL))+.2*smooth(.22,.42,xL)-.45*smooth(-.24,-.14,xL)*(1-smooth(-.06,.04,xL));
  const ep=clamp(fp/.019*.8,.05,.5), detail=1-smooth(.25,.55,fp/.019);
  const lugDepth=(.0012+.0038*soft)*detail*keep*(1-.75*age);
  const floor=-depth*prof;
  const h=floor-(detail>0?lugDepth*bootLugs(a,b,xL,sole,ep):0);
  const rim=.30*depth*soft*Math.exp(-(((d-.009)/.007)**2))*(1+1.3*smooth(.3,.5,xL)+.8*(1-smooth(-.5,-.3,xL)))*(partial===3?.3:1);
  compose(acc,h,floor,m,rim,soft*keep,wet*keep);
}

// ---------------------------------------------------------------------------
// WGSL: the same height functions plus per-pixel parallax, normals and sun
// self-shadowing. roadImprint() is called for ground pixels only.
export const IMPRINT_FAR=16.0;
export const imprintWGSL = /* wgsl */ `
@group(1) @binding(23) var<storage,read> imprints:array<u32>;
struct ImprintAcc { h:f32, floor:f32, contact:f32, wet:f32, T:f32 }
struct Imprint { offset:vec2f, slope:vec2f, h:f32, contact:f32, wet:f32, water:f32, sun:f32, amount:f32, pond:f32, shore:f32 }
// Per-pixel firmness noise (lug break-up), evaluated once.
var<private> imCrisp:f32;
fn imF(i:u32)->f32 {return bitcast<f32>(imprints[i]);}
// Hash without Sine, after David Hoskins (MIT License).
fn imHash(x:f32,z:f32)->f32 {
  var qx=fract(x*.1031); var qz=fract(z*.1031); var qy=fract((x+z)*.0973);
  let d=qx*(qy+33.33)+qz*(qx+33.33)+qy*(qz+33.33);
  qx+=d; qy+=d; qz+=d;
  return fract((qx+qy)*qz);
}
fn imNoise(p:vec2f)->f32 {
  let i=floor(p); let f=p-i; let u=f*f*(3.0-2.0*f);
  let a=imHash(i.x,i.y); let b=imHash(i.x+1.0,i.y); let c=imHash(i.x,i.y+1.0); let d=imHash(i.x+1.0,i.y+1.0);
  return a+(b-a)*u.x+(c-a)*u.y+(a-b-c+d)*u.x*u.y;
}
fn imBars(phase:f32,duty:f32,e:f32)->f32 {
  let t=abs(fract(phase)-.5)*2.0;
  return 1.0-smoothstep(duty-e,duty+e,t);
}
fn imTread(s:f32,u:f32,hw:f32,pattern:u32,e:f32)->f32 {
  let au=abs(u); let half=select(0.0,.5,u<0.0);
  if(pattern==1u) {
    let p=.06;
    return imBars(s/p+half+au*hw/p*.85,.42,e*1.4)*smoothstep(.06,.12,au)*(1.0-smoothstep(.90,.98,au));
  }
  let p=.046;
  let centre=imBars(s/p+half+.55*au*hw/p,.50,e)*smoothstep(.05,.10,au)*(1.0-smoothstep(.40,.45,au));
  let shoulder=imBars(s/p+half+.25+.2*au*hw/p,.58,e)*smoothstep(.50,.55,au)*(1.0-smoothstep(.90,.97,au));
  let sipe=1.0-.6*imBars(s/p+half+.5+.55*au*hw/p,.10,e*2.0)*smoothstep(.1,.4,au);
  return max(centre,shoulder)*sipe;
}
fn imSoleCurve(x:f32,vIn:array<f32,8>)->f32 {
  var v=vIn;
  var xs=array<f32,8>(-.44,-.30,-.17,-.05,.07,.19,.31,.40);
  if(x<=xs[0]) {return v[0];}
  for(var i=1;i<8;i++) {
    if(x<xs[i]) {return v[i-1]+(v[i]-v[i-1])*smoothstep(xs[i-1],xs[i],x);}
  }
  return v[7];
}
fn imSole(x:f32,y:f32)->f32 {
  let roundT=sqrt(max(0.0,1.0-pow(max(0.0,x-.36)/.14,2.0)));
  let roundH=sqrt(max(0.0,1.0-pow(max(0.0,-.40-x)/.10,2.0)));
  let half=imSoleCurve(x,array<f32,8>(.118,.132,.127,.113,.150,.180,.176,.150))*roundT*roundH;
  let c=imSoleCurve(x,array<f32,8>(-.006,-.008,-.010,-.006,.010,.020,.022,.030));
  return max(abs(y-c)-half,abs(x)-.5);
}
fn imBootLugs(a:f32,b:f32,xL:f32,dEdge:f32,e:f32)->f32 {
  let ab=abs(b);
  let fore=imBars((a-.9*ab)/.021,.56,e)*imBars((ab+.35*a)/.019,.70,e)*smoothstep(-.03,0.0,xL);
  let heel=imBars(a/.019,.58,e)*imBars(b/.021+.25,.72,e)*(1.0-smoothstep(-.23,-.19,xL));
  let rim=(1.0-smoothstep(-.011,-.007,dEdge))*imBars(a/.018+.5,.62,e);
  return max(max(fore,heel),rim);
}
fn imCompose(acc:ptr<function,ImprintAcc>,h:f32,floor:f32,m:f32,rim:f32,soft:f32,wet:f32) {
  let T=(*acc).T;
  (*acc).h+=T*(m*h+(1.0-m)*rim); (*acc).floor+=T*m*floor;
  (*acc).contact+=T*m*soft; (*acc).wet+=T*m*wet; (*acc).T=T*(1.0-m);
}
fn imStamp(o:u32,p:vec2f,fp:f32,acc:ptr<function,ImprintAcc>) {
  let flags=imprints[o+7u]; let packed=imprints[o+6u];
  if((flags&3u)==0u) {
    let a=vec2f(imF(o),imF(o+1u)); let ab=vec2f(imF(o+2u),imF(o+3u))-a; let hw=imF(o+5u);
    let len=length(ab); let dir=ab/len; let r=p-a;
    let along=dot(r,dir); let across=r.x*dir.y-r.y*dir.x;
    let tS=imF(o+8u); let tE=imF(o+9u);
    if(along<across*tS || along>=len+across*tE || abs(across)>hw*1.5) {return;}
    let t=clamp(along/len,0.0,1.0);
    let station=imF(o+4u)+along-across*mix(tS,tE,t);
    let soft=mix(f32(packed&255u),f32((packed>>8u)&255u),t)/255.0;
    let wet=mix(f32((packed>>16u)&255u),f32(packed>>24u),t)/255.0;
    let slip=f32((flags>>8u)&255u)/255.0;
    let edge=abs(abs(across)/hw-1.0)<.3;
    let u=across/hw+select(0.0,.07*(imNoise(p*31.0)-.5),edge);
    let au=abs(u); let presence=smoothstep(.02,.30,soft+.12*(imNoise(p*11.0)-.5));
    let depth=(.002+.022*soft*soft)*presence;
    let e=clamp(fp/.046*.8,.04,.5); let detail=1.0-smoothstep(.25,.55,fp/.046);
    let crispness=smoothstep(.18,.55,soft+imCrisp);
    var lugs=.45*slip;
    if(detail>0.0) {lugs+=imTread(station,u,hw,(flags>>2u)&3u,e)*(1.0-slip);}
    let lugDepth=(.0015+.0065*soft)*crispness*detail*presence;
    let floor=-depth*(1.0-.35*smoothstep(.6,1.0,au));
    let h=floor-lugDepth*lugs;
    let m=(1.0-smoothstep(.86,1.0,au))*presence;
    var rim=0.0;
    if(au>.86) {rim=.30*depth*smoothstep(.2,.6,soft)*exp(-pow((au-1.12)/.15,2.0))*(.5+imNoise(p*9.0));}
    imCompose(acc,h,floor,m,rim,soft*presence,wet*presence);
    return;
  }
  if((flags&3u)!=1u) {return;}
  let c=vec2f(imF(o),imF(o+1u)); let f=vec2f(imF(o+2u),imF(o+3u)); let L=imF(o+4u); let side=imF(o+5u);
  let r=p-c; let a=dot(r,f); let b=(r.x*f.y-r.y*f.x)*-side;
  if(abs(a)>L*.62 || abs(b)>L*.30) {return;}
  let soft=f32(packed&255u)/255.0; let wet=f32((packed>>8u)&255u)/255.0; let partial=(packed>>16u)&255u;
  let xL=a/L; let yL=b/L;
  let sole=imSole(xL,yL)*L;
  let d=sole+select(0.0,.002*(imNoise(p*70.0)-.5),abs(sole)<.006);
  // Older prints slump: softer walls, filled lugs, shallower floor.
  let age=f32(packed>>24u)/255.0;
  let e=max(.0025+.007*age,fp*.7);
  let m=1.0-smoothstep(-e,e,d+e*.6);
  var keep=1.0;
  if(partial==1u) {keep=1.0-smoothstep(-.14,0.0,xL);}
  if(partial==2u) {keep=smoothstep(-.24,-.08,xL);}
  let depth=(.0015+.012*soft)*select(1.0,.4,partial==3u)*keep*(1.0-.35*age);
  let prof=1.0+.25*(1.0-smoothstep(-.48,-.30,xL))+.2*smoothstep(.22,.42,xL)-.45*smoothstep(-.24,-.14,xL)*(1.0-smoothstep(-.06,.04,xL));
  let ep=clamp(fp/.019*.8,.05,.5); let detail=1.0-smoothstep(.25,.55,fp/.019);
  let lugDepth=(.0012+.0038*soft)*detail*keep*(1.0-.75*age);
  let floor=-depth*prof;
  var h=floor;
  if(detail>0.0) {h-=lugDepth*imBootLugs(a,b,xL,sole,ep);}
  let rim=.30*depth*soft*exp(-pow((d-.009)/.007,2.0))*(1.0+1.3*smoothstep(.3,.5,xL)+.8*(1.0-smoothstep(-.5,-.3,xL)))*select(1.0,.3,partial==3u);
  imCompose(acc,h,floor,m,rim,soft*keep,wet*keep);
}
const IMPRINT_PICKS=8u;
// Newest stamps first; stop once the surface is fully covered.
fn imEval(p:vec2f,fp:f32,picks:ptr<function,array<u32,8>>,n:u32)->ImprintAcc {
  var acc=ImprintAcc(0.0,0.0,0.0,0.0,1.0);
  for(var k=i32(n)-1;k>=0;k--) {
    imStamp((*picks)[k],p,fp,&acc);
    if(acc.T<.01) {break;}
  }
  return acc;
}
// Residual water stands only in tread/lug grooves of wet prints, a few mm
// below the print floor; never as a sheet (pools belong to the road).
fn imSurface(acc:ImprintAcc)->f32 {
  return select(acc.h,max(acc.h,acc.floor-.0035),acc.wet>.62);
}
fn roadImprint(world:vec3f,eye:vec3f,n:vec3f,fp:f32,sun:vec3f,mineral:f32)->Imprint {
  var out=Imprint(vec2f(0),vec2f(0),0.0,0.0,0.0,0.0,1.0,0.0,0.0,0.0);
  if(imprints[7]==0u) {return out;}
  let toEye=eye-world; let dist=length(toEye);
  let amount=(1.0-smoothstep(${(IMPRINT_FAR*.62).toFixed(1)},${IMPRINT_FAR.toFixed(1)},dist))*smoothstep(.08,.45,mineral);
  if(amount<=0.0) {return out;}
  let p0=world.xz;
  let cell=vec2i(floor((p0-vec2f(imF(0u),imF(1u)))*imF(2u)));
  let dims=vec2i(i32(imprints[3]),i32(imprints[4]));
  if(any(cell<vec2i(0)) || any(cell>=dims)) {return out;}
  let entry=imprints[12+cell.x+cell.y*dims.x];
  let count=entry&255u;
  if(count==0u) {return out;}
  let pomFar=imF(9u);
  let v=toEye/dist;
  let vy=max(dot(v,n),.22);
  let pomFade=1.0-smoothstep(pomFar*.6,pomFar,dist);
  let ray=(v.xz-n.xz*dot(v,n))/vy*pomFade;
  let reach=.045*length(ray)+.02;
  var picks:array<u32,8>; var np=0u; var deepest=0.0;
  let base=imprints[5]+(entry>>8u); let prim=imprints[6];
  var level=-1e9;
  for(var k=0u;k<count;k++) {
    let o=prim+imprints[base+k]*10u;
    let kind=imprints[o+7u]&3u;
    if(kind==2u) {
      let q=p0-vec2f(imF(o),imF(o+1u)); let f=vec2f(imF(o+2u),imF(o+3u));
      let e=length(vec2f(dot(q,f),q.x*f.y-q.y*f.x)/vec2f(imF(o+4u),imF(o+5u)));
      level=max(level,imF(o+6u)-.06*smoothstep(.7,1.0,e));
      continue;
    }
    var d:f32; var r:f32; var bound:f32;
    let packed=imprints[o+6u];
    if(kind==0u) {
      let a=vec2f(imF(o),imF(o+1u)); let ab=vec2f(imF(o+2u),imF(o+3u))-a;
      let t=clamp(dot(p0-a,ab)/dot(ab,ab),0.0,1.0);
      d=length(p0-a-t*ab); r=imF(o+5u)*1.5+.05;
      let s=f32(max(packed&255u,(packed>>8u)&255u))/255.0;
      bound=.002+.022*s*s+.008;
    } else {
      d=length(p0-vec2f(imF(o),imF(o+1u))); r=imF(o+4u)*.66;
      bound=(.0015+.012*f32(packed&255u)/255.0)*1.25+.005;
    }
    // Keep the newest stamps when more than eight overlap.
    if(d<r+reach) {
      if(np==IMPRINT_PICKS) {for(var j=1u;j<IMPRINT_PICKS;j++){picks[j-1u]=picks[j];} np--;}
      picks[np]=o; np++; deepest=max(deepest,bound);
    }
  }
  out.shore=smoothstep(-.035,0.0,level-world.y);
  if(level-world.y>.004) {
    out.pond=smoothstep(.004,.012,level-world.y); out.amount=amount; out.shore=1.0;
    if(out.pond>=1.0) {return out;}
  }
  if(np==0u) {out.amount=amount*out.shore; return out;}
  imCrisp=.35*(imNoise(p0*1.3)-.5);
  // Height at the pixel itself. Untouched ground (or a rim) is its own
  // intersection: the parallax ray only descends into depressions.
  var acc=imEval(p0,fp,&picks,np);
  let h0=imSurface(acc);
  if(acc.T>.999 && abs(h0)<2e-5) {out.amount=amount*out.shore; return out;}
  var p=p0;
  if(pomFade>0.0 && h0<0.0) {
    // Linear search from the ground plane to the deepest local stamp, then
    // one secant step between the last two samples.
    let bottom=-deepest;
    let steps=clamp(ceil(deepest*length(ray)/.0045),1.0,imF(8u));
    var levA=0.0; var dA=-h0; var levB=bottom; var dB=0.0; var found=false;
    for(var k=1.0;k<=steps;k+=1.0) {
      let lev=bottom*k/steps;
      let d=lev-imSurface(imEval(p0+ray*lev,fp,&picks,np));
      if(d<=0.0) {levB=lev; dB=d; found=true; break;}
      levA=lev; dA=d;
    }
    let lev=select(bottom,levA+(levB-levA)*dA/max(dA-dB,1e-6),found);
    p=p0+ray*lev;
    acc=imEval(p,fp,&picks,np);
  }
  let eps=max(.0015,.5*fp);
  let hx=imSurface(imEval(p+vec2f(eps,0.0),fp,&picks,np));
  let hz=imSurface(imEval(p+vec2f(0.0,eps),fp,&picks,np));
  out.offset=p-p0; out.h=imSurface(acc); out.contact=acc.contact; out.wet=acc.wet;
  out.water=select(0.0,smoothstep(0.0,.001,out.h-acc.h),acc.wet>.62);
  out.slope=vec2f(hx-out.h,hz-out.h)/eps*(1.0-out.water);
  out.amount=amount;
  // Sun visibility over the print relief near the camera.
  let shadowFar=imF(10u);
  let near=(1.0-smoothstep(shadowFar*.7,shadowFar,dist))*smoothstep(.05,.25,sun.y);
  if(near>0.0) {
    let toward=sun.xz/max(sun.y,.2);
    var blocker=0.0;
    for(var k=0u;k<2u;k++) {
      var riseT=array<f32,2>(.004,.014); let rise=riseT[k];
      let hk=imSurface(imEval(p+toward*rise,fp,&picks,np));
      blocker=max(blocker,(hk-out.h-rise)/rise);
    }
    out.sun=1.0-.6*near*smoothstep(0.0,.5,blocker);
  }
  return out;
}
`;
