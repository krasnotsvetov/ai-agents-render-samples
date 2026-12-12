import {TAU,add,sub,scale,norm,clamp,wrap,rng} from '../treeMath.js';
import {stem,section,surfaceSample} from '../treeAxis.js';
import {buildStemWood} from '../treeMesh.js';
import {makeLogRootPlate} from './rootPlate.js';
import {fitPeel,scannedButt} from './deadwood.js';
import {usesScannedBreak,PropMesh} from './propMesh.js';
import {splinterEnd} from './brokenEnd.js';
import {makeSpruce} from '../spruce.js';

// A downed Norway spruce is a felled tree from the same generator as the
// standing ones: its taper, whorl spacing, dead lower limbs, junction collars
// and bark come from makeSpruce. The tree is laid along +X (butt at the
// origin, local +Y up), its needles are gone, and its limbs are broken by
// the fall and by decay. The butt is an upturned root plate or a splintered
// break.
//
// Decay classes (after the Nordic five-class system for downed spruce):
//  1 fresh: bark intact, dead limbs kept; those that struck the ground are
//    snapped at the duff and the rest prop the stem off the floor
//  2 bark loosening: limbs broken back to a third or half, twigs gone,
//    lichen and the first moss cushions on the upper side
//  3 bark half lost: short stubs, top broken off, moss over the top, settled
//  4 bark gone: few stubs, soft and oval in section, moss mantle, sunk
//  5 a moss-covered mound of brown-rotted wood, deeply sunk

const lerp=(a,b,t)=>a+(b-a)*t;
const flattening=[0,0,0,.04,.16,.32];
// Stem rest height above the duff along its underside, by decay class.
const restLift=[0,.03,0,0,0,0];

// A part of an axis, s in [0,1] mapping to t in [t0,t1], with its own
// attachments remapped. Optionally broken at the far end.
function subAxis(axis,t0,t1,extra={}) {
  const span=t1-t0, map=s=>t0+s*span;
  const rows=[];
  for(const row of axis.attachmentLevels) {
    const kept=row.filter(x=>x.t>t0+.002&&x.t<t1-.002).map(x=>({...x,t:(x.t-t0)/span}));
    if(kept.length) rows.push(kept);
  }
  const base=axis.radius.call(axis,t0,0), tip=axis.radius.call(axis,t1,0);
  return stem({
    point:s=>axis.point(map(s)),
    radius:(s,a)=>axis.radius.call(axis,map(s),a),
    color:(s,a)=>axis.color.call(axis,map(s),a),
    length:axis.length*span,baseRadius:base,tipRadius:tip,ref:axis.ref,material:axis.material,
    broken:axis.broken&&t1>=1,fracturePhase:axis.fracturePhase??0,nAround:axis.nAround,step:axis.step,
    order:axis.order,shootSeats:[],corkAnchors:null,
    ...extra,attachmentLevels:extra.attachmentLevels??rows,
  });
}

// The host shaft starts at t=0. Attach the break to this exact ring in
// each tier, including the oval cross-section of a slumped stem.
function closeButt(mesh,axis,sides,seed,decay,uprooted) {
  const f=section(axis,0),outward=scale(f.forward,-1);
  if(uprooted) {
    // The sod surface is displaced on both sides of its nominal plane.
    // Carry the bark into the root mass so its open rim stays buried.
    const inset=scale(outward,.13);
    const outer=[],inner=[];
    for(let i=0;i<=sides;i++) {
      const sample=surfaceSample(axis,0,TAU*i/sides);
      outer.push(mesh.vertex(sample,axis.material));
      inner.push(mesh.vertex({...sample,p:add(sample.p,inset),uv:[sample.uv[0],sample.uv[1]-.13/.56]},axis.material));
    }
    mesh.join(inner,outer);
    const core=mesh.vertex({p:add(f.center,inset),n:outward,uv:[.5,.5],color:[.13,.09,.055]},15);
    for(let i=0;i<sides;i++)mesh.triangle(inner[i],inner[i+1],core);
    return;
  }
  const cap=new PropMesh(),radius=axis.radius(0,0);
  splinterEnd(cap,{p:f.center,t:outward,a:f.a,b:scale(f.b,-1)},radius,{
    seed,decay:(decay-1)/4,kind:decay>=4?'decayed':'snap',sides,
    rimRadius:angle=>axis.radius(0,-angle),
  });
  const first=mesh.nv;
  for(let i=0;i<cap.v.length;i+=12) {
    const v=cap.v;
    mesh.vertex({p:v.slice(i,i+3),n:v.slice(i+3,i+6),uv:v.slice(i+6,i+8),color:v.slice(i+8,i+11)},v[i+11]);
  }
  for(let i=0;i<cap.i.length;i+=3)mesh.oriented(first+cap.i[i],first+cap.i[i+1],first+cap.i[i+2]);
}

// Felled spruce forms per decay class. A suppressed stand tree with a high
// crown base gives the long, self-pruned lower bole typical of windfalls.
const FORM={competition:.75,crownBase:.46,crownAsymmetry:.06,crownSpread:.92,stemLean:.2};

export function makeLog(seed,{length=12,radius=.22,decay=1,butt='snapped',plate=null,waterlogged=false}={}) {
  const R=rng(seed>>>0);
  // Snapped stems leave a stump; the lying piece runs from the break to the
  // top (or to a broken top in older classes).
  const breakHeight=butt==='snapped'?lerp(1.2,3.5,R()):0;
  const minTop=decay>=2?[0,0,.030,.045,.06,.075][decay]*lerp(.8,1.25,R()):0;
  const treeSeed=(seed*2654435761)>>>0||7;
  // Grow a tree large enough for the requested butt radius and length.
  let growth=clamp(Math.max((length+breakHeight+.6)/19.5,radius/.30),.32,1.3),trunk,t0,t1;
  for(let pass=0;pass<4;pass++) {
    // Branches that fell into water retain their forked ends longer than
    // those crushed against forest soil.
    const form=waterlogged?{...FORM,competition:.42,crownBase:.27}:FORM;
    trunk=makeSpruce(treeSeed,{...form,growth,structureOnly:true}).trunk;
    const tAt=y=>clamp((y-trunk.point(0)[1])/trunk.length);
    t0=butt==='snapped'?tAt(breakHeight):tAt(0);
    t1=1;
    if(minTop) for(let t=t0;t<1;t+=.002) if(trunk.radius(t,0)<minTop){t1=t;break;}
    const available=(t1-t0)*trunk.length;
    if(available>=length-.05||growth>=1.3) {t1=Math.min(t1,tAt(breakHeight+length));break;}
    growth=Math.min(1.3,growth*Math.max(1.05,(length+.3)/available));
  }
  const roll=R()*TAU;
  // Tree frame (Y up the stem) to log frame (+X along the stem).
  const u=[0,Math.cos(roll),Math.sin(roll)],w=[0,Math.sin(roll),-Math.cos(roll)];
  const origin=trunk.point(t0);
  // A grown stem is never ruler-straight: a lateral sweep and, with age, a
  // sag that lets the middle settle into the duff.
  const lengthGuess=(t1-t0)*trunk.length;
  const sweep=lerp(.10,.28,R())*(R()<.5?-1:1)*lengthGuess/12, sweepPhase=lerp(-.4,.4,R());
  const sag=[0,.03,.05,.08,.10,.12][decay]*lengthGuess/10;
  const bend=x=>{const f=Math.max(0,Math.min(1,x/lengthGuess));return [Math.sin(Math.PI*f)*-sag,sweep*Math.sin(Math.PI*f+sweepPhase*Math.sin(Math.PI*f))];};
  const toLog=p=>{const q=sub(p,origin),x=q[1],b=bend(x);return [x,q[0]*u[1]+q[2]*w[1]+b[0],q[0]*u[2]+q[2]*w[2]+b[1]];};
  const dirLog=d=>[d[1],d[0]*u[1]+d[2]*w[1],d[0]*u[2]+d[2]*w[2]];
  const flat=flattening[decay]??0;
  const downAngle=wrap(Math.PI-roll);
  const stemAxis=subAxis(trunk,t0,t1,{
    broken:t1<1,fracturePhase:R()*TAU,
    // Soft rotten wood slumps: the vertical section shortens.
    ...(flat?{radius:(s,a)=>trunk.radius(t0+s*(t1-t0),a)*(1-flat*Math.cos(a+roll)**2)}:{}),
  });
  if(t1<1) stemAxis.tipRadius=trunk.radius(t1,0)*lerp(.55,.8,R());
  stemAxis.order=0;
  // Underside line of the stem in the log frame: the floor it falls onto.
  const soundRadius=stemAxis.radius.bind(stemAxis);
  const under=s=>{const p=toLog(stemAxis.point(s));return p[1]-soundRadius(s,downAngle);};
  const stemLength=toLog(stemAxis.point(1))[0];
  const y0=under(0),y1=under(1);
  const lift=restLift[decay]??0;
  const floorAt=x=>lerp(y0,y1,clamp(x/stemLength))-lift;
  // Dead limbs: break those that strike the floor, shorten by decay class.
  const keepTable=[1,1,.82,.55,.25,.06], reachTable=[9,9,.36,.20,.09,.05];
  const deadColor=(phase,v0)=>(s,a)=>{
    const v=v0*(.95+.045*Math.sin(a*3+s*4+phase));
    const silver=clamp(.35+.42*Math.cos(a+phase)+.25*Math.sin(s*7+phase)+.12*decay);
    return [(.136+.040*silver)*v,(.096+.051*silver)*v,(.067+.053*silver)*v];
  };
  const contacts=[];
  let limbs=0;
  // An old drowned stem may retain one stout lateral in the plane of the
  // fall. Keep its actual grown junction and one of its secondary forks.
  let survivingFork=null, best=-Infinity;
  if(waterlogged && decay>=4)for(const row of stemAxis.attachmentLevels)for(const a of row) {
    if(!a.child || a.t<.51 || a.t>.82)continue;
    const c=a.child,p=toLog(c.point(0)),q=toLog(c.point(.72));
    const spread=Math.abs(q[2]-p[2]);
    // The broken crown rises from the wet side of the shaft: an
    // oblique fork has both lateral spread and clearance above the bed.
    const score=Math.min(1.55,spread)-4.5*Math.abs(a.t-.68)-1.5*Math.abs(q[1]-p[1]-.52)+5*c.baseRadius;
    if(score>best){best=score;survivingFork=c;}
  }
  let forkAxis;
  function breakLimb(child,depth,retained=false) {
    if(depth>1 && decay>=2 && !((retained || (waterlogged && decay<=3)) && depth===2)) return null;
    const L=child.length;
    // Find the first station that would pass below the floor.
    let k=1;
    for(let i=1;i<=24;i++) {
      const s=i/24,p=toLog(child.point(s));
      if(p[1]<floorAt(p[0])+(depth===1?.0:.02)) {k=Math.max(0,(i-1)/24+.5/24);break;}
    }
    let struck=k<1;
    if(depth===1) {
      // Fresh: limbs whole. Older: snapped back to an absolute length.
      const reach=retained ? 2.45 : (waterlogged && decay<=3 ? (decay===2?2.45:1.55) : reachTable[decay])*lerp(.45,1.4,R());
      const cap=Math.min(1,reach/Math.max(.05,L));
      if(cap<k){k=cap;struck=false;}
    }
    if(k*L<Math.max(.04,child.baseRadius*1.5)) return null;
    const phase=R()*TAU;
    const stout=retained && depth===1?1.52:1;
    const out=subAxis(child,0,Math.min(1,k),{
      ...(stout>1?{baseRadius:child.baseRadius*stout,radius:(s,a)=>stout*child.radius.call(child,s*k,a)}:{}),
      broken:k<.999||child.broken,fracturePhase:phase,color:child.material===0?child.color:deadColor(phase,lerp(.8,1.2,R())),
    });
    out.tipRadius=k<.999?child.radius.call(child,Math.min(1,k),0)*lerp(.6,.9,R()):child.tipRadius;
    out.order=depth;
    if(struck) {const q=toLog(child.point(k));q.stub=true;contacts.push(q);}
    for(const s of [.5,1]) {const q=toLog(out.point(s));q.stub=true;contacts.push(q);}
    if(retained && depth===1)forkAxis=out;
    const survivor=retained && depth===1 ? out.attachmentLevels.flat()
      .filter(q=>q.child && q.t>.25 && q.t<.85).sort((a,b)=>b.child.baseRadius-a.child.baseRadius)[0] : null;
    // Secondary axes of the kept part.
    for(const row of out.attachmentLevels) for(let i=0;i<row.length;i++) {
      if(!row[i].child) continue;
      row[i]={...row[i],child:breakLimb(row[i].child,depth+1,row[i]===survivor)};
    }
    out.attachmentLevels=out.attachmentLevels.map(r=>r.filter(x=>x.child||x.scar)).filter(r=>r.length);
    return out;
  }
  const rows=[];
  for(const row of stemAxis.attachmentLevels) {
    const kept=[];
    for(const a of row) {
      if(a.scar){kept.push(a);continue;}
      const retained=a.child===survivingFork && !!a.child;
      if(!a.child||(!retained && R()>keepTable[decay])) continue;
      const child=breakLimb(a.child,1,retained);
      if(child){kept.push({...a,child});limbs++;}
    }
    if(kept.length) rows.push(kept);
  }
  stemAxis.attachmentLevels=rows;
  const plateMesh=butt==='uprooted'
    ? makeLogRootPlate(R,plate,decay,trunk.radius(clamp(t0+1/trunk.length,0,1),0))
    : null;
  const peel=usesScannedBreak({butt,decay,shore:waterlogged})?fitPeel(stemAxis,roll,seed):null;
  const built=buildStemWood(stemAxis,(mesh,detail)=>{
    const sides=detail?stemAxis.nAround:20;
    const endSeed=seed^0x2545f491;
    if(peel)scannedButt(mesh,stemAxis,sides,endSeed,detail);
    else closeButt(mesh,stemAxis,sides,endSeed,decay,!!plateMesh);
  });
  // Apply the same sweep to the bark, its collars and every daughter axis.
  const toLogMesh=m=>{
    const v=m.vertices;
    for(let i=0;i<v.length;i+=12) {
      const p=toLog([v[i],v[i+1],v[i+2]]),n=dirLog([v[i+3],v[i+4],v[i+5]]);
      // Inverse-transpose normal of the vertical and lateral shaft bend.
      const f=clamp(p[0]/lengthGuess),a=Math.PI*f,rate=p[0]>0 && p[0]<lengthGuess?Math.PI/lengthGuess:0;
      const dy=-sag*rate*Math.cos(a);
      const dz=sweep*Math.cos(a+sweepPhase*Math.sin(a))*rate*(1+sweepPhase*Math.cos(a));
      const normal=norm([n[0]-dy*n[1]-dz*n[2],n[1],n[2]]);
      v[i]=p[0];v[i+1]=p[1];v[i+2]=p[2];v[i+3]=normal[0];v[i+4]=normal[1];v[i+5]=normal[2];
    }
    return m;
  };
  const wood=toLogMesh(built.wood),woodMid=toLogMesh(built.woodMid);
  // Underside profile for seating: the stem's lowest generator line, the
  // plate, root ends and every limb contact.
  const profile=[];
  const stations=Math.ceil(stemLength/.25);
  for(let i=0;i<=stations;i++) {
    const s=i/stations,c=toLog(stemAxis.point(s));
    profile.push([c[0],under(s),c[2]]);
  }
  if(plateMesh) {
    const v=plateMesh.vertices;
    for(let i=0;i<plateMesh.seatVertices*12;i+=12*5){const q=[v[i],v[i+1],v[i+2]];q.plate=plateMesh.allow;profile.push(q);}
  }
  profile.push(...contacts);
  const centerline=Array.from({length:Math.ceil(stemLength/.5)+1},(_,i)=>{
    const s=Math.min(1,i*.5/stemLength);
    return {pos:toLog(stemAxis.point(s)),radius:(soundRadius(s,0)+soundRadius(s,Math.PI/2))*.5};
  });
  const buttRadius=centerline[Math.min(2,centerline.length-1)].radius;
  return {axis:stemAxis,peel,wood,woodMid,plate:plateMesh,plateMid:plateMesh?.far??null,profile,centerline,length:stemLength,radius:buttRadius,
    topRadius:centerline[centerline.length-1].radius,decay,butt,stubs:limbs,roll,
    survivingFork:forkAxis?Array.from({length:13},(_,i)=>toLog(forkAxis.point(i/12))):null};
}
