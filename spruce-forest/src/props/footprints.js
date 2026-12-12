// Fixed world-metre cells for compact, conservative horizontal projections.
// Each source triangle belongs to a small local cluster. Every face, including
// a branch crossing a cluster boundary, contributes its complete bounds.
export const MAX_LOG_PITCH=.24;

export function logClusters(log) {
  const cells=new Map();
  for(const mesh of [log.wood,log.woodMid,log.plate,log.plateMid]) {
    if(!mesh) continue;
    const v=mesh.vertices,idx=mesh.indices;
    for(let i=0;i<idx.length;i+=3) {
      const a=12*idx[i],b=12*idx[i+1],c=12*idx[i+2];
      const ix=Math.floor((v[a]+v[b]+v[c])/.9);
      const iy=Math.floor((v[a+1]+v[b+1]+v[c+1])/1.5);
      const iz=Math.floor((v[a+2]+v[b+2]+v[c+2])/.9);
      const key=(ix*1024+iy)*1024+iz;
      let box=cells.get(key);
      if(!box){box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];cells.set(key,box);}
      for(let k=0;k<3;k++) {
        box[k]=Math.min(box[k],v[a+k],v[b+k],v[c+k]);
        box[k+3]=Math.max(box[k+3],v[a+k],v[b+k],v[c+k]);
      }
    }
  }
  return [...cells.values()];
}

// Before seating, enclose every angle the pitch solver can select. After
// seating use the solved angle. Bark relief is clamped to 9 mm in local space.
export function projectLog(boxes,spec,pitch=null) {
  const [ax,az]=spec.a, yaw=Math.atan2(spec.b[1]-az,spec.b[0]-ax);
  const c=Math.cos(yaw),s=Math.sin(yaw),scale=spec.scale??1,relief=.009;
  const cp=Math.cos(pitch??MAX_LOG_PITCH),sp=Math.sin(pitch??MAX_LOG_PITCH);
  return boxes.map(([x0,y0,z0,x1,y1,z1])=>{
    let lo,hi;
    if(pitch===null) {
      const shift=Math.max(Math.abs(y0),Math.abs(y1))*sp;
      lo=Math.min(x0,x0*cp)-shift;hi=Math.max(x1,x1*cp)+shift;
    } else {
      lo=x0*cp-Math.max(y0*sp,y1*sp);hi=x1*cp-Math.min(y0*sp,y1*sp);
    }
    const x=(lo+hi)*.5*scale,z=(z0+z1)*.5*scale;
    return {id:spec.id,kind:'log',x:ax+c*x-s*z,z:az+s*x+c*z,c,s,
      u:((hi-lo)*.5+relief)*scale,v:((z1-z0)*.5+relief)*scale};
  });
}

function distance(shape,x,z) {
  const dx=x-shape.x,dz=z-shape.z;
  if(shape.r!==undefined) return Math.hypot(dx,dz)-shape.r;
  const u=Math.abs(dx*shape.c+dz*shape.s)-shape.u;
  const v=Math.abs(dz*shape.c-dx*shape.s)-shape.v;
  return Math.hypot(Math.max(0,u),Math.max(0,v))+Math.min(Math.max(u,v),0);
}
function halfSize(shape) {
  if(shape.r!==undefined) return [shape.r,shape.r];
  return [Math.abs(shape.c)*shape.u+Math.abs(shape.s)*shape.v,Math.abs(shape.s)*shape.u+Math.abs(shape.c)*shape.v];
}
function overlaps(a,b) {
  if(a.r!==undefined)return distance(b,a.x,a.z)<=a.r;
  if(b.r!==undefined)return distance(a,b.x,b.z)<=b.r;
  // Separating-axis test in both oriented rectangle frames.
  const dx=b.x-a.x,dz=b.z-a.z;
  const c=Math.abs(a.c*b.c+a.s*b.s),s=Math.abs(a.c*b.s-a.s*b.c);
  return Math.abs(dx*a.c+dz*a.s)<=a.u+c*b.u+s*b.v &&
         Math.abs(dz*a.c-dx*a.s)<=a.v+s*b.u+c*b.v &&
         Math.abs(dx*b.c+dz*b.s)<=b.u+c*a.u+s*a.v &&
         Math.abs(dz*b.c-dx*b.s)<=b.v+s*a.u+c*a.v;
}

// All shapes are construction-time data. Searches touch only nearby buckets.
// A signed overlap at a point can be attributed to the saved object's ID.
export class PropFootprints {
  constructor(){this.cells=new Map();this.size=0;}
  add(shape) {
    const [ex,ez]=halfSize(shape);
    this.visit(shape.x,shape.z,ex,ez,key=>{
      let bucket=this.cells.get(key);
      if(!bucket){bucket=[];this.cells.set(key,bucket);}
      bucket.push(shape);
    });
    this.size++;
  }
  visit(x,z,ex,ez,f) {
    for(let i=Math.floor((x-ex)/2);i<=Math.floor((x+ex)/2);i++) {
      for(let j=Math.floor((z-ez)/2);j<=Math.floor((z+ez)/2);j++) {
        if(f(i+','+j))return true;
      }
    }
    return false;
  }
  intersects(x,z,padding=0) {
    if(!this.size)return false;
    return this.visit(x,z,padding,padding,key=>{
      const list=this.cells.get(key);
      if(list) for(const shape of list) if(distance(shape,x,z)<=padding)return true;
    });
  }
  overlaps(shape) {
    const [ex,ez]=halfSize(shape);
    return this.visit(shape.x,shape.z,ex,ez,key=>{
      const list=this.cells.get(key);
      if(list) for(const other of list) if(overlaps(shape,other))return true;
    });
  }
  contacts(x,z,radius) {
    const contacts=new Map();
    this.visit(x,z,radius,radius,key=>{
      for(const shape of this.cells.get(key)??[]) {
        const overlap=radius-distance(shape,x,z);
        if(overlap>0 && overlap>(contacts.get(shape.id)?.overlap??0))
          contacts.set(shape.id,{id:shape.id,kind:shape.kind,target:'hero',overlap});
      }
    });
    return [...contacts.values()];
  }
}
