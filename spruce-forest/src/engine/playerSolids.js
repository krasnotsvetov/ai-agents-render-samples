import {add,sub,scale,dot,cross,inverse,transformPoint} from './math.js';

// A moving sphere touches either a face, an edge cylinder, or an endpoint.
// Keep only incoming roots: backing out and sliding from a contact remain free.
export function sweepTriangle(start,delta,radius,a,b,c,hit) {
  const ab=sub(b,a),ac=sub(c,a),ap=sub(start,a),n=cross(ab,ac);
  const area2=dot(n,n);
  if(area2<1e-28) return;
  const len=Math.sqrt(area2), signed=dot(n,ap)/len, velocity=dot(n,delta)/len;
  if((signed>radius && signed+velocity*hit.t>radius) ||
     (signed< -radius && signed+velocity*hit.t< -radius)) return;
  if(velocity*signed<0) {
    const side=Math.sign(signed),t=Math.max(0,(side*radius-signed)/velocity);
    if(t<hit.t) {
      const p=add(ap,scale(delta,t));
      const u=dot(n,cross(p,ac)),v=dot(n,cross(ab,p));
      if(u>=0 && v>=0 && u+v<=area2) {
        hit.t=t;hit.normal=scale(n,side/len);
      }
    }
  }
  const vv=dot(delta,delta);
  function roundFeature(vertex,edge) {
    const rel=sub(start,vertex),d2=dot(edge,edge);
    if(d2<1e-24) return;
    const u=dot(rel,edge)/d2,du=dot(delta,edge)/d2;
    const lateral=sub(rel,scale(edge,u)),motion=sub(delta,scale(edge,du));
    const test=(offset,velocity,speed2,isEdge)=>{
      const toward=dot(offset,velocity),gap=dot(offset,offset)-radius*radius;
      if(toward>=0 || speed2<1e-24) return;
      const discriminant=toward*toward-speed2*gap;
      if(discriminant<=0) return;
      const t=gap<=0?0:gap/(-toward+Math.sqrt(discriminant));
      if(t>=hit.t || (isEdge && (u+du*t<=0 || u+du*t>=1))) return;
      const normal=add(offset,scale(velocity,t)),length=Math.sqrt(dot(normal,normal));
      if(length>1e-12) {hit.t=t;hit.normal=scale(normal,1/length);}
    };
    test(rel,delta,vv,false);test(lateral,motion,dot(motion,motion),true);
  }
  roundFeature(a,ab);roundFeature(b,sub(c,b));roundFeature(c,scale(ac,-1));
}

const emptyBox=()=>[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
function grow(box,x,y,z) {
  box[0]=Math.min(box[0],x);box[1]=Math.min(box[1],y);box[2]=Math.min(box[2],z);
  box[3]=Math.max(box[3],x);box[4]=Math.max(box[4],y);box[5]=Math.max(box[5],z);
}
function hierarchy(items,lo=0,hi=items.length) {
  if(hi-lo===1) return items[lo];
  const box=emptyBox();
  for(let i=lo;i<hi;i++) {
    const b=items[i].box;grow(box,b[0],b[1],b[2]);grow(box,b[3],b[4],b[5]);
  }
  let axis=0;
  for(let k=1;k<3;k++) if(box[k+3]-box[k]>box[axis+3]-box[axis]) axis=k;
  const cut=box[axis]+box[axis+3];
  let mid=lo;
  for(let i=lo;i<hi;i++) {
    const b=items[i].box;
    if(b[axis]+b[axis+3]<cut) {const q=items[i];items[i]=items[mid];items[mid++]=q;}
  }
  if(mid===lo || mid===hi) mid=(lo+hi)>>1;
  return {box,left:hierarchy(items,lo,mid),right:hierarchy(items,mid,hi)};
}
function visit(root,start,delta,pad,hit,leaf) {
  const b=root.box;
  let near=0,far=hit.t;
  for(let k=0;k<3;k++) {
    const lo=b[k]-pad[k]-start[k],hi=b[k+3]+pad[k]-start[k],v=delta[k];
    if(v===0) {if(lo>0 || hi<0) return;}
    else {
      const a=lo/v,z=hi/v;
      near=Math.max(near,Math.min(a,z));far=Math.min(far,Math.max(a,z));
      if(near>far) return;
    }
  }
  if(root.left) {
    visit(root.left,start,delta,pad,hit,leaf);visit(root.right,start,delta,pad,hit,leaf);
  } else leaf(root);
}

// Retain only positions and structural indices, shared by every instance of
// this prototype. Groups of adjacent emitted faces fit short ring strips.
export function makeWoodSolid(mesh) {
  const {vertices,indices,stemIndexCount}=mesh;
  const intervals=[];let cursor=0,count=0;
  for(const [a,b] of [...mesh.flexible,[stemIndexCount,stemIndexCount]].sort((x,y)=>x[0]-y[0])) {
    if(a>cursor) {intervals.push([cursor,a]);count+=a-cursor;}
    cursor=Math.max(cursor,b);
  }
  const slots=new Uint32Array(vertices.length/12),faces=new Uint32Array(count);
  let n=0,f=0;
  for(const [a,b] of intervals) for(let j=a;j<b;j++) {
    const id=indices[j];if(!slots[id]) slots[id]=++n;
    faces[f++]=slots[id]-1;
  }
  const pos=new Float32Array(3*n);
  for(let i=0;i<slots.length;i++) if(slots[i]) {
    const k=3*(slots[i]-1);pos[k]=vertices[i*12];pos[k+1]=vertices[i*12+1];pos[k+2]=vertices[i*12+2];
  }
  const leaves=[];
  for(let i=0;i<count;) {
    const start=i,end=Math.min(i+3*16,count),box=emptyBox();
    for(;i<end;i++) {const k=faces[i]*3;grow(box,pos[k],pos[k+1],pos[k+2]);}
    leaves.push({start,end,box});
  }
  return {pos,faces,root:hierarchy(leaves),rootIndices:mesh.rootIndexCount};
}

function transformedBox(box,m) {
  const h=[0,1,2].map(k=>(box[k+3]-box[k])*.5),center=transformPoint(m,box.slice(0,3).map((v,k)=>v+h[k]));
  const e=[0,1,2].map(k=>Math.abs(m[k])*h[0]+Math.abs(m[k+4])*h[1]+Math.abs(m[k+8])*h[2]);
  return [...sub(center,e),...add(center,e)];
}
// All refined points stay in the source triangle plus the displacement
// operator's 9 mm clamp. Bound instance stretch, including nonuniform scales.
function stretchBound(m) {
  const x=m.subarray(0,3),y=m.subarray(4,7),z=m.subarray(8,11);
  const xy=Math.abs(dot(x,y)),xz=Math.abs(dot(x,z)),yz=Math.abs(dot(y,z));
  return Math.sqrt(Math.max(dot(x,x)+xy+xz,dot(y,y)+xy+yz,dot(z,z)+xz+yz));
}
const windWeight=y=>{const t=Math.max(0,Math.min(1,(y-.3)/16.7));return t*t*(3-2*t);};
// Wind moves along a fixed world-space vector. Enclose every animated
// version of this face in its extrusion along that vector. A resting eye
// stays safe at future times without being pushed away on the lee side.
const windDirection=[.69,0,.39],windAmplitude=.071;
function sweepWoodFace(start,delta,radius,relief,a,b,c,hit) {
  const high=Math.max(a[1],b[1],c[1])+relief,weight=windWeight(high);
  if(weight===0) {sweepTriangle(start,delta,radius,a,b,c,hit);return;}
  const low=Math.min(a[1],b[1],c[1])-relief;
  const phase=p=>p[0]*.13+p[2]*.07;
  const pa=phase(a),pb=phase(b),pc=phase(c);
  const min=Math.min(pa,pb,pc)-.15*relief,max=Math.max(pa,pb,pc)+.15*relief;
  const mid=(min+max)*.5,span=(max-min)*.5;
  const midRipple=.71*(high+low)*.5+2.7*mid,rippleSpan=.71*(high-low)*.5+2.7*span;
  // |sin(a)-sin(b)| <= |a-b|. These phase intervals include every
  // barycentric point of the face and the worker's bark displacement.
  const center=scale(windDirection,-weight*(.06*Math.sin(mid)+.011*Math.sin(midRipple)));
  const excursion=weight*(windAmplitude+.06*span+.011*rippleSpan);
  const x=add(a,center),y=add(b,center),z=add(c,center);
  let near=0,far=hit.t;
  for(let k=0;k<3;k++) {
    const pad=radius+excursion*windDirection[k];
    const lower=Math.min(x[k],y[k],z[k])-pad-start[k],upper=Math.max(x[k],y[k],z[k])+pad-start[k];
    if(delta[k]===0) {if(lower>0 || upper<0) return;}
    else {
      const p=lower/delta[k],q=upper/delta[k];
      near=Math.max(near,Math.min(p,q));far=Math.min(far,Math.max(p,q));
      if(near>far) return;
    }
  }
  const range=scale(windDirection,excursion);
  const lo=[sub(x,range),sub(y,range),sub(z,range)],hi=[add(x,range),add(y,range),add(z,range)];
  sweepTriangle(start,delta,radius,...lo,hit);sweepTriangle(start,delta,radius,...hi,hit);
  for(let i=0;i<3;i++) {
    const j=(i+1)%3;
    sweepTriangle(start,delta,radius,lo[i],lo[j],hi[j],hit);
    sweepTriangle(start,delta,radius,lo[i],hi[j],hi[i],hit);
  }
}
const worlds=new WeakMap();
function standIndex(world) {
  const revision=world.standRevisions.lighting,old=worlds.get(world);
  if(old?.revision===revision) return old.root;
  const objects=[];
  for(const tree of world.trees) {
    const wood=world.variants[tree.prototypeIndex].playerWood,m=tree.node.world;
    const box=transformedBox(wood.root.box,m),relief=.009*stretchBound(m);
    const sway=2*windAmplitude*.793*windWeight(box[4]+relief);
    for(let k=0;k<3;k++) {box[k]-=sway+relief;box[k+3]+=sway+relief;}
    objects.push({box,wood,m,relief,firstIndex:tree.rimWood?wood.rootIndices:0});
  }
  const root=hierarchy(objects);worlds.set(world,{revision,root});return root;
}

export function sweepWood(world,start,delta,radius,hit) {
  const endY=start[1]+delta[1]*hit.t;
  visit(standIndex(world),start,delta,[radius,radius,radius],hit,instance=>{
    const {m,wood,relief}=instance;
    // Rank-deficient, e.g. a temporarily zero-scaled game instance, has no
    // invertible local space. The regular planted instances are nonsingular.
    if(instance.inv===undefined) {
      try {instance.inv=inverse(m);} catch {instance.inv=null;}
    }
    if(!instance.inv) return;
    const inv=instance.inv,local=transformPoint(inv,start);
    const d=[0,1,2].map(k=>inv[k]*delta[0]+inv[4+k]*delta[1]+inv[8+k]*delta[2]);
    const skin=radius+relief,excursion=2*windAmplitude*windWeight(Math.max(endY,start[1])+skin);
    const pad=[0,1,2].map(k=>skin*Math.hypot(inv[k],inv[4+k],inv[8+k])+excursion*Math.abs(.69*inv[k]+.39*inv[8+k]));
    const {pos,faces}=wood;
    function vertex(i) {
      const k=faces[i]*3,x=pos[k],y=pos[k+1],z=pos[k+2];
      return [m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]];
    }
    visit(wood.root,local,d,pad,hit,group=>{
      for(let i=Math.max(group.start,instance.firstIndex);i<group.end;i+=3) {
        const a=vertex(i),b=vertex(i+1),c=vertex(i+2);
        sweepWoodFace(start,delta,skin,relief,a,b,c,hit);
      }
    });
  });
}

export function sweepPlayground(world,p,d,r,hit) {
  sweepWood(world,p,d,r,hit);
  const lo=p.map((v,k)=>Math.min(v,v+d[k]*hit.t)-r);
  const hi=p.map((v,k)=>Math.max(v,v+d[k]*hit.t)+r);
  const a=[0,0,0],b=[0,0,0],c=[0,0,0];
  world.visitGround(p,scale(d,hit.t),r,(vertices,indices,begin,end)=>{
    for(let i=begin;i<end;i+=3) {
      const j=12*indices[i],k=12*indices[i+1],l=12*indices[i+2];
      let overlaps=true;
      for(let axis=0;axis<3;axis++) {
        a[axis]=vertices[j+axis]; b[axis]=vertices[k+axis]; c[axis]=vertices[l+axis];
        if(Math.max(a[axis],b[axis],c[axis])<lo[axis] || Math.min(a[axis],b[axis],c[axis])>hi[axis]) {
          overlaps=false;break;
        }
      }
      if(overlaps)sweepTriangle(p,d,r,a,b,c,hit);
    }
  });
}
