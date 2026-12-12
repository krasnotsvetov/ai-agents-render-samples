import {deadwoodEnds,deadwoodStrip} from './deadwoodScan.js';
import {TAU,add,sub,cross,dot,scale,norm,wrap,clamp} from '../treeMath.js';
import {section,direction,surfaceSample} from '../treeAxis.js';

import {SCAN_U} from './propMesh.js';
const smooth=x=>{const t=clamp(x);return t*t*(3-2*t);};
const signedAngle=a=>Math.atan2(Math.sin(a),Math.cos(a));

// One torn side of the measured log is unrolled in metres. The same
// coordinates locate the incised wood and its photographed surface.
export function fitPeel(axis,roll,seed) {
  const strip=deadwoodStrip,oldRadius=axis.radius.bind(axis);
  const phase=TAU*((Math.imul(seed,2654435761)>>>0)/4294967296);
  const r=oldRadius(0,0);
  const fit=clamp(r/.19,.68,1.30);
  const length=Math.min(strip.length*fit,axis.length*.56);
  const width=Math.min(strip.width*fit,2.7*r);
  const start=-.14*length;
  // The damaged flank continues inboard from the bark at the break.
  const bearing=1.06-roll+.32*Math.sin(phase);
  const span=width/r;
  const collars=axis.attachmentLevels.flat().filter(c=>Math.abs(c.t*axis.length-(start+.5*length))<.5*length+.5)
    .map(c=>({x:c.t*axis.length,a:c.angle,
      height:c.scar?.tall??3.2*c.child.baseRadius,width:c.scar?.wide??2.3*c.child.baseRadius}));
  const coords=(x,angle)=>{
    const u=(x-start)/length;
    if(u<0 || u>1)return null;
    const v=.5+signedAngle(angle-bearing-.09*Math.sin(6*u+phase))/span;
    if(v<0 || v>1)return null;
    const lo=.10+.073*Math.cos(8*v+phase)+.055*Math.sin(21*v)+.035*Math.sin(49*v+phase);
    const hi=.91+.049*Math.cos(14*v)+.049*Math.sin(31*v+phase)+.033*Math.sin(72*v);
    const left=.08+.054*Math.sin(8*u+phase)+.034*Math.cos(26*u);
    const right=.91+.055*Math.cos(11*u+phase)+.035*Math.sin(22*u+1);
    let edge=Math.min((u-lo)*length,(hi-u)*length,(v-left)*width,(right-v)*width);
    for(const c of collars) {
      const along=(x-c.x)/(c.height+.035),around=r*signedAngle(angle-c.a)/(c.width+.028);
      edge=Math.min(edge,(Math.hypot(along,around)-1)*Math.min(c.height+.035,c.width+.028));
    }
    if(edge<=0)return null;
    return {u,v,edge,weight:smooth(edge/.020)};
  };
  const relief=(s)=>{
    const x=s.u*(strip.rows-1),y=s.v*(strip.cols-1);
    const i=Math.min(Math.floor(x),strip.rows-2),j=Math.min(Math.floor(y),strip.cols-2);
    const f=x-i,g=y-j,k=i*strip.cols+j,h=strip.height;
    const a=h[k]*(1-g)+h[k+1]*g,b=h[k+strip.cols]*(1-g)+h[k+strip.cols+1]*g;
    // The thin high lip is sound cork. A few millimetres further in the
    // cambium falls onto the measured longitudinal section.
    const inset=clamp((a*(1-f)+b*f)*fit,-r*.28,r*.05)-Math.min(.009,r*.055);
    return s.weight*inset+.0035*Math.sin(Math.PI*smooth(s.edge/.016));
  };
  axis.radius=(t,a)=>{
    const base=oldRadius(t,a),s=coords(t*axis.length,a);
    return s?base+relief(s):base;
  };
  const steps=Math.ceil(length/.042);
  axis.detailCuts=Array.from({length:steps+1},(_,i)=>(start+length*i/steps)/axis.length).filter(t=>t>0&&t<1);
  // All main-stem UVs retain their original cylindrical chart through bark
  // refinement. Branch charts can overlap numerically; verify longitudinal
  // position as well before attaching the scan.
  return (x,material,u,v)=>{
    if(material!==0 || x<start-.025 || x>start+length+.025)return null;
    const tile=TAU*axis.baseRadius/axis.repeats;
    const t=-Math.expm1(-(v-axis.uvBase[1])*.82*tile/axis.length)/.82;
    if(Math.abs(x-t*axis.length)>.024)return null;
    const s=coords(t*axis.length,(u-axis.uvBase[0])*TAU/axis.repeats);
    if(!s)return null;
    const [u0,v0,u1,v1]=strip.uv;
    return {u:u0+(u1-u0)*s.u,v:v0+(v1-v0)*s.v,weight:s.weight};
  };
}

// A source section and the host have different vertex counts. Walk their
// two angular boundaries and emit a continuous strip between them.
function joinRings(mesh,outer,inner) {
  let a=0,b=0;
  while(a+1<outer.length || b+1<inner.length) {
    const p=outer[a],q=inner[b];
    if(a+1<outer.length && (b+1===inner.length || outer[a+1].angle<=inner[b+1].angle)) {
      mesh.triangle(p.id,outer[++a].id,q.id);
    } else {
      mesh.triangle(p.id,inner[++b].id,q.id);
    }
  }
}

export function scannedButt(mesh,axis,sides,seed,detail) {
  const end=deadwoodEnds[0];
  const lod=end.lods[detail?0:1],v=lod.vertices,ids=lod.indices,f=section(axis,0);
  const twist=TAU*((Math.imul(seed,1597334677)>>>0)/4294967296);
  const r=(axis.radius(0,0)+axis.radius(0,Math.PI*.5))*.5,k=r/end.radius;
  const first=mesh.nv;
  const seam=angle=>r*(.16+.065*Math.sin(3*angle+twist)+.055*Math.cos(5*angle-twist));
  const angles=[],positions=[];
  // Interpolate the measured cut contour during only the final part of a
  // radius. Deeper cracks, occluded faces and overhangs keep their topology.
  const boundary=Array.from(lod.rim,id=>({id,sourceAngle:wrap(Math.atan2(v[id*8+2],v[id*8+1])+twist),
    radius:Math.hypot(v[id*8+1],v[id*8+2])}));
  const edgeLength=(p,q)=>Math.hypot(v[p.id*8+1]-v[q.id*8+1],v[p.id*8+2]-v[q.id*8+2]);
  const perimeter=boundary.reduce((sum,p,i)=>sum+edgeLength(p,boundary[(i+1)%boundary.length]),0);
  let length=0;
  const byPosition=new Map();
  for(let i=0;i<boundary.length;i++) {
    const p=boundary[i];
    p.angle=wrap(boundary[0].sourceAngle+TAU*length/perimeter);
    byPosition.set(v[p.id*8+1]+','+v[p.id*8+2],p);
    length+=edgeLength(p,boundary[(i+1)%boundary.length]);
  }
  // The cut has slight undercuts. Arc length unfolds its actual edge loop
  // onto the intact skin without connecting across a re-entrant splinter.
  const sorted=boundary.slice().sort((a,b)=>a.sourceAngle-b.sourceAngle);
  function contour(a) {
    let lo=0,hi=sorted.length;
    while(lo<hi){const m=(lo+hi)>>1;if(sorted[m].sourceAngle<a)lo=m+1;else hi=m;}
    const b=sorted[lo%sorted.length],p=sorted[(lo+sorted.length-1)%sorted.length];
    const t=clamp(wrap(a-p.sourceAngle)/Math.max(1e-8,wrap(b.sourceAngle-p.sourceAngle)));
    return {angle:wrap(p.angle+t*signedAngle(b.angle-p.angle)),radius:p.radius+(b.radius-p.radius)*t};
  }
  const ca=Math.cos(twist),sa=Math.sin(twist);
  for(let i=0;i<v.length;i+=8){
    const x=v[i],sourceAngle=wrap(Math.atan2(v[i+2],v[i+1])+twist);
    const neck=smooth(1+x/(end.radius*.85));
    const cut=(x===0 && byPosition.get(v[i+1]+','+v[i+2])) || contour(sourceAngle);
    const a=wrap(sourceAngle+neck*signedAngle(cut.angle-sourceAngle));
    const host=axis.radius(0,a);
    const radial=Math.hypot(v[i+1],v[i+2])*k*(1+neck*(host/(cut.radius*k)-1));
    const d=direction(f,a),along=x*k-neck*seam(a);
    const p=add(add(f.center,scale(f.forward,along)),scale(d,radial));
    const n=norm(add(scale(f.forward,v[i+3]),add(scale(f.a,ca*v[i+4]-sa*v[i+5]),scale(f.b,sa*v[i+4]+ca*v[i+5]))));
    angles.push(a);positions.push(p);
    const tile=TAU*axis.baseRadius/axis.repeats;
    mesh.vertex({p,n,uv:[SCAN_U+v[i+6],v[i+7]],color:[a/TAU*axis.repeats,along/tile,smooth(-x/(end.radius*.55))]},15);
  }
  // Transport the source shading normals through the bent neck. Sum the
  // incident face areas on both sides of each UV seam before rotating.
  const groups=new Map(),vertices=[];
  for(let i=0;i<v.length;i+=8){
    const key=v[i]+','+v[i+1]+','+v[i+2];
    let group=groups.get(key);
    if(!group){group={before:[0,0,0],after:[0,0,0]};groups.set(key,group);}
    vertices.push({group,source:add(scale(f.forward,v[i]),add(scale(f.a,ca*v[i+1]-sa*v[i+2]),scale(f.b,sa*v[i+1]+ca*v[i+2])))});
  }
  for(let i=0;i<ids.length;i+=3){
    const a=ids[i],b=ids[i+1],c=ids[i+2];
    mesh.oriented(first+a,first+b,first+c);
    const p=vertices[a].source,q=vertices[b].source,t=vertices[c].source;
    const before=cross(sub(q,p),sub(t,p));
    const after=cross(sub(positions[b],positions[a]),sub(positions[c],positions[a]));
    for(const id of [a,b,c]){
      const group=vertices[id].group;
      for(let j=0;j<3;j++){group.before[j]+=before[j];group.after[j]+=after[j];}
    }
  }
  for(let id=0;id<vertices.length;id++){
    if(v[id*8]<-end.radius*.86)continue;
    const group=vertices[id].group,a=norm(group.before),b=norm(group.after);
    const turn=cross(a,b),c=dot(a,b),i=(first+id)*12+3;
    const n=mesh.vertices.subarray(i,i+3);
    const tilt=cross(turn,n);
    if(c>-.98)mesh.vertices.set(norm(add(n,add(tilt,scale(cross(turn,tilt),1/(1+c))))),i);
  }
  const hostRing=Array.from({length:sides+1},(_,i)=>{
    const angle=TAU*i/sides;
    return {angle,id:mesh.vertex(surfaceSample(axis,0,angle),axis.material)};
  });
  const ordered=boundary.slice().sort((a,b)=>a.angle-b.angle);
  const cuff=[...ordered,ordered[0]].map(({id},index)=>{
    const a=angles[id]+(index===ordered.length?TAU:0),sample=surfaceSample(axis,0,a);
    const tile=TAU*axis.baseRadius/axis.repeats;
    return {angle:a,id:mesh.vertex({...sample,p:positions[id],uv:[sample.uv[0],sample.uv[1]-seam(a)/tile]},axis.material)};
  });
  joinRings(mesh,hostRing,cuff);
}
