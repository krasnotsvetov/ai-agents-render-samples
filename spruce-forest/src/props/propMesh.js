// Shared helpers for the procedural deadwood props: a growable mesh in the
// engine's 12-float vertex layout, a seeded 3-D value noise and a tube
// builder with rotation-minimizing frames. All functions are pure.
import {TAU,add,sub,scale,dot,cross,norm,clamp,rng} from '../treeMath.js';
export {TAU,add,sub,scale,dot,cross,norm,clamp,rng};

// Material 15 below this U range uses the original torn wood charts.
export const SCAN_U=256;
export const usesScannedBreak=({butt,decay,shore})=>butt==='snapped' && decay>=1 && (decay<=3 || !!shore);
export const MAT = {bark:0, twigBark:1, debris:10, fracture:15};

export class PropMesh {
  constructor() {this.v=[];this.i=[];}
  get count() {return this.v.length/12;}
  vertex(p,n,uv,color,mat) {
    const id=this.v.length/12;
    this.v.push(p[0],p[1],p[2],n[0],n[1],n[2],uv[0],uv[1],color[0],color[1],color[2],mat);
    return id;
  }
  tri(a,b,c) {this.i.push(a,b,c);}
  pos(id) {const k=id*12;return [this.v[k],this.v[k+1],this.v[k+2]];}
  // Wind a triangle so its face normal agrees with the shading normals.
  oriented(a,b,c) {
    const p=this.pos(a),q=this.pos(b),r=this.pos(c),v=this.v;
    const f=cross(sub(q,p),sub(r,p));
    const n=[0,1,2].map(k=>v[a*12+3+k]+v[b*12+3+k]+v[c*12+3+k]);
    if(dot(f,n)<0) this.i.push(a,c,b); else this.i.push(a,b,c);
  }
  // Area-weighted smooth normals for a vertex range (welded grids only).
  smoothNormals(first=0,last=this.count,firstIndex=0) {
    const v=this.v,acc=new Float64Array((last-first)*3);
    for(let t=firstIndex;t<this.i.length;t+=3) {
      const a=this.i[t],b=this.i[t+1],c=this.i[t+2];
      if(a<first||a>=last||b<first||b>=last||c<first||c>=last) continue;
      const f=cross(sub(this.pos(b),this.pos(a)),sub(this.pos(c),this.pos(a)));
      for(const id of [a,b,c]) for(let k=0;k<3;k++) acc[(id-first)*3+k]+=f[k];
    }
    for(let id=first;id<last;id++) {
      const j=(id-first)*3,n=norm([acc[j],acc[j+1],acc[j+2]]);
      v[id*12+3]=n[0];v[id*12+4]=n[1];v[id*12+5]=n[2];
    }
  }
  finish(label='prop') {
    const vertices=new Float32Array(this.v);
    const indices=this.count>65535?new Uint32Array(this.i):new Uint16Array(this.i);
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    for(let k=0;k<vertices.length;k+=12) for(let j=0;j<3;j++) {
      lo[j]=Math.min(lo[j],vertices[k+j]);hi[j]=Math.max(hi[j],vertices[k+j]);
    }
    return {label,vertices,indices,bounds:{center:lo.map((x,j)=>(x+hi[j])/2),extent:lo.map((x,j)=>(hi[j]-x)/2)}};
  }
}

function hash3(x,y,z,seed) {
  let h=Math.imul(x|0,0x8da6b343)^Math.imul(y|0,0xd8163841)^Math.imul(z|0,0xcb1ab31f)^Math.imul(seed|0,0x165667b1);
  h=Math.imul(h^(h>>>13),0x5bd1e995);h^=h>>>15;
  return (h>>>0)/4294967296;
}
const fade=t=>t*t*t*(t*(t*6-15)+10);
export function noise3(x,y,z,seed=0) {
  const xi=Math.floor(x),yi=Math.floor(y),zi=Math.floor(z);
  const u=fade(x-xi),v=fade(y-yi),w=fade(z-zi);
  const l=(a,b,t)=>a+(b-a)*t;
  const c=(i,j,k)=>hash3(xi+i,yi+j,zi+k,seed);
  return l(l(l(c(0,0,0),c(1,0,0),u),l(c(0,1,0),c(1,1,0),u),v),
           l(l(c(0,0,1),c(1,0,1),u),l(c(0,1,1),c(1,1,1),u),v),w);
}
export function fbm(p,f,octaves,seed) {
  let a=.5,s=0,t=0;
  for(let o=0;o<octaves;o++) {
    s+=a*(noise3(p[0]*f,p[1]*f,p[2]*f,seed+o*17)-.5);t+=a;
    a*=.5;f*=2.03;
  }
  return s/t; // roughly -0.5..0.5
}
// Cellular crumb: distance to the nearest jittered feature point (0..~1).
export function crumb(p,f,seed) {
  const x=p[0]*f,y=p[1]*f,z=p[2]*f,xi=Math.floor(x),yi=Math.floor(y),zi=Math.floor(z);
  let d1=9,d2=9;
  for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++) {
    const cx=xi+i+hash3(xi+i,yi+j,zi+k,seed),cy=yi+j+hash3(xi+i,yi+j,zi+k,seed+1),cz=zi+k+hash3(xi+i,yi+j,zi+k,seed+2);
    const d=Math.hypot(x-cx,y-cy,z-cz);
    if(d<d1){d2=d1;d1=d;}else if(d<d2)d2=d;
  }
  return {d1,d2};
}

export const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};

// A tube along a polyline. `radius(j)` per point, `ring(j,a)` may perturb the
// section. `attr(j,a,p,n,along)` returns {uv,color,mat}. Returns the ring
// vertex ids and the last frame for end caps.
export function tube(mesh,points,radii,sides,attr,{ref=null,shape=null,closeStart=false}={}) {
  const count=points.length;
  if(count<2) return null;
  const tangents=points.map((p,j)=>norm(sub(points[Math.min(count-1,j+1)],points[Math.max(0,j-1)])));
  const t0=tangents[0];
  if(!ref || Math.abs(dot(norm(ref),t0))>.95) ref=Math.abs(t0[1])<.9?[0,1,0]:[1,0,0];
  let a=norm(cross(t0,ref));
  let along=0;
  const rings=[];const frames=[];
  for(let j=0;j<count;j++) {
    if(j>0) {
      along+=Math.hypot(...sub(points[j],points[j-1]));
      // Rotation-minimizing transport of the side vector.
      const t=tangents[j];a=norm(sub(a,scale(t,dot(a,t))));
    }
    const t=tangents[j],b=cross(t,a);
    frames.push({p:points[j],t,a,b,along,r:radii[j]});
    const ring=[];
    for(let k=0;k<=sides;k++) {
      const ang=TAU*k/sides,c=Math.cos(ang),s=Math.sin(ang);
      const dir=add(scale(a,c),scale(b,s));
      const r=radii[j]*(shape?shape(j,ang):1);
      const p=add(points[j],scale(dir,r));
      const {uv,color,mat}=attr(j,ang,p,dir,along);
      ring.push(mesh.vertex(p,dir,uv,color,mat));
    }
    if(j>0) {
      const prev=rings[j-1];
      for(let k=0;k<sides;k++) {
        mesh.tri(prev[k],prev[k+1],ring[k]);mesh.tri(ring[k],prev[k+1],ring[k+1]);
      }
    }
    rings.push(ring);
  }
  if(closeStart) {
    const f=frames[0],c=mesh.vertex(points[0],scale(f.t,-1),[0,0],[0,0,0],mesh.v[rings[0][0]*12+11]);
    for(let k=0;k<sides;k++) mesh.tri(c,rings[0][k+1],rings[0][k]);
  }
  return {rings,frames};
}
