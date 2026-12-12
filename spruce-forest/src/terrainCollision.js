import {add,sub,scale,dot,cross,unit} from './engine/math.js';
import {sweepTriangle} from './engine/playerSolids.js';

const vertex=(v,id)=>[v[12*id],v[12*id+1],v[12*id+2]];
const overlaps=(b,x0,z0,x1,z1)=>x1>=b.minX && x0<=b.maxX && z1>=b.minZ && z0<=b.maxZ;
const inside=(b,x,z)=>x>=b.minX && x<=b.maxX && z>=b.minZ && z<=b.maxZ;

// Keep the standard parametric grid for untouched terrain. A folded chart
// needs a second broad phase keyed to the *final* world-space coordinates.
export function createTerrainTriangleIndex(vertices,indices,bounds) {
  const cells=new Map(), cellSize=1;
  let minY=Infinity, maxY=-Infinity;
  for(let i=0;i<indices.length;i+=3) {
    const a=12*indices[i],b=12*indices[i+1],c=12*indices[i+2];
    const x0=Math.min(vertices[a],vertices[b],vertices[c]),x1=Math.max(vertices[a],vertices[b],vertices[c]);
    const z0=Math.min(vertices[a+2],vertices[b+2],vertices[c+2]),z1=Math.max(vertices[a+2],vertices[b+2],vertices[c+2]);
    if(!bounds.some(box=>overlaps(box,x0,z0,x1,z1))) continue;
    minY=Math.min(minY,vertices[a+1],vertices[b+1],vertices[c+1]);
    maxY=Math.max(maxY,vertices[a+1],vertices[b+1],vertices[c+1]);
    for(let z=Math.floor(z0/cellSize);z<=Math.floor(z1/cellSize);z++) for(let x=Math.floor(x0/cellSize);x<=Math.floor(x1/cellSize);x++) {
      const key=x+','+z;
      if(!cells.has(key)) cells.set(key,[]);
      cells.get(key).push(i);
    }
  }
  function visit(p,d,r,fn) {
    const x0=Math.min(p[0],p[0]+d[0])-r,x1=Math.max(p[0],p[0]+d[0])+r;
    const z0=Math.min(p[2],p[2]+d[2])-r,z1=Math.max(p[2],p[2]+d[2])+r;
    const seen=new Set();
    for(const box of bounds) {
      if(!overlaps(box,x0,z0,x1,z1)) continue;
      const left=Math.floor(Math.max(x0,box.minX)/cellSize),right=Math.floor(Math.min(x1,box.maxX)/cellSize);
      const bottom=Math.floor(Math.max(z0,box.minZ)/cellSize),top=Math.floor(Math.min(z1,box.maxZ)/cellSize);
      for(let z=bottom;z<=top;z++) for(let x=left;x<=right;x++) for(const i of cells.get(x+','+z)??[]) {
        if(!seen.has(i)) {seen.add(i);fn(vertices,indices,i,i+3);}
      }
    }
  }
  // Faces straddling a patch boundary still belong to ordinary traversal
  // on its outer side. De-duplicate only faces actually supplied by a query.
  function combine(ordinary) {
    return (p,d,r,fn)=>{
      const x0=Math.min(p[0],p[0]+d[0])-r,x1=Math.max(p[0],p[0]+d[0])+r;
      const z0=Math.min(p[2],p[2]+d[2])-r,z1=Math.max(p[2],p[2]+d[2])+r;
      if(!bounds.some(box=>overlaps(box,x0,z0,x1,z1))) return ordinary(p,d,r,fn);
      if(bounds.some(b=>inside(b,x0,z0) && inside(b,x1,z1))) return visit(p,d,r,fn);
      const visited=new Set();
      visit(p,d,r,(v,idx,i,end)=>{visited.add(i);fn(v,idx,i,end);});
      ordinary(p,d,r,(v,idx,start,end)=>{
        let begin=start;
        for(let i=start;i<end;i+=3) if(visited.has(i)) {
          if(i>begin) fn(v,idx,begin,i);
          begin=i+3;
        }
        if(begin<end) fn(v,idx,begin,end);
      });
    };
  }
  const contains=(x,z)=>bounds.some(b=>inside(b,x,z));
  const surfacesAt=(x,z)=>traceTriangles(visit,[x,minY-1,z],[0,1,0],maxY-minY+2);
  function topAt(x,z) {
    let highest=-Infinity;
    for(const i of cells.get(Math.floor(x/cellSize)+','+Math.floor(z/cellSize))??[]) {
      const a=12*indices[i],b=12*indices[i+1],c=12*indices[i+2];
      const ux=vertices[b]-vertices[a],uz=vertices[b+2]-vertices[a+2];
      const vx=vertices[c]-vertices[a],vz=vertices[c+2]-vertices[a+2];
      const det=ux*vz-uz*vx;
      if(det>=-1e-14) continue;
      const dx=x-vertices[a],dz=z-vertices[a+2];
      const u=(dx*vz-dz*vx)/det,w=(ux*dz-uz*dx)/det;
      if(u>=-1e-8 && w>=-1e-8 && u+w<=1.00000001)
        highest=Math.max(highest,vertices[a+1]+u*(vertices[b+1]-vertices[a+1])+w*(vertices[c+1]-vertices[a+1]));
    }
    return highest;
  }
  return {visit,combine,contains,topAt,surfacesAt,bounds};
}

function traceTriangles(visit,origin,direction,length) {
  const ray=unit(direction),hits=[];
  if(!(length>0 && Number.isFinite(length)) || !dot(ray,ray)) return hits;
  visit(origin,scale(ray,length),1e-7,(v,idx,start,end)=>{
    for(let i=start;i<end;i+=3) {
      const a=vertex(v,idx[i]),ab=sub(vertex(v,idx[i+1]),a),ac=sub(vertex(v,idx[i+2]),a);
      const p=cross(ray,ac),det=dot(ab,p);
      if(Math.abs(det)<1e-12) continue;
      const ap=sub(origin,a),u=dot(ap,p)/det;
      if(u< -1e-8 || u>1+1e-8) continue;
      const q=cross(ap,ab),w=dot(ray,q)/det;
      if(w< -1e-8 || u+w>1+1e-8) continue;
      const distance=dot(ac,q)/det;
      if(distance>=-1e-8 && distance<=length+1e-8)
        hits.push({point:add(origin,scale(ray,distance)),normal:unit(cross(ab,ac)),triangle:i/3,distance});
    }
  });
  hits.sort((a,b)=>a.distance-b.distance || a.triangle-b.triangle);
  // A ray hitting a shared edge/vertex crosses the surface once there.
  return hits.filter((h,i)=>!i || Math.abs(h.distance-hits[i-1].distance)>1e-6);
}

function castBody(visit,p,d,r,spine) {
  const hit={t:1,normal:null};
  const lo=p.map((v,k)=>Math.min(v,v+d[k])-r);
  const hi=p.map((v,k)=>Math.max(v,v+d[k])+r);
  hi[1]+=spine;
  visit(p,d,r,(v,idx,start,end)=>{
    for(let i=start;i<end;i+=3) {
      const a=vertex(v,idx[i]),b=vertex(v,idx[i+1]),c=vertex(v,idx[i+2]);
      if(a.some((x,k)=>Math.max(x,b[k],c[k])<lo[k] || Math.min(x,b[k],c[k])>hi[k])) continue;
      sweepTriangle(p,d,r,a,b,c,hit);
      if(!spine) continue;
      // Translating a vertical capsule against a triangle equals translating
      // its bottom sphere against that triangle extruded down by its spine.
      const corners=[a,b,c],lower=corners.map(v=>[v[0],v[1]-spine,v[2]]);
      sweepTriangle(p,d,r,...lower,hit);
      for(let k=0;k<3;k++) {
        const j=(k+1)%3;
        sweepTriangle(p,d,r,corners[k],corners[j],lower[j],hit);
        sweepTriangle(p,d,r,corners[k],lower[j],lower[k],hit);
      }
    }
  });
  return hit.normal ? hit : null;
}

export function createTerrainCollision(visit,height,index=null) {
  const raycast=(origin,direction,maxDistance=1000)=>traceTriangles(visit,origin,direction,maxDistance);
  const surfacesAt=(x,z)=>index?.contains(x,z) ? index.surfacesAt(x,z) :
    raycast([x,height(x,z)-1,z],[0,1,0],2);
  function supportAt(x,z,maxY=Infinity) {
    const surfaces=surfacesAt(x,z);
    for(let i=surfaces.length-1;i>=0;i--)
      if(surfaces[i].normal[1]>0 && surfaces[i].point[1]<=maxY+1e-6) return surfaces[i];
    return null;
  }
  const eyeHeight=1.65;
  function walk(eye,[dx,dz]) {
    const steps=Math.ceil(Math.hypot(dx,dz)/.14);
    if(!Number.isFinite(steps)) throw new TypeError('Expected finite walk displacement');
    let pos=eye;
    for(let s=0;s<steps;s++) {
      const foot=pos[1]-eyeHeight;
      const ground=supportAt(pos[0]+dx/steps,pos[2]+dz/steps,foot+.22);
      if(!ground || ground.normal[1]<.5 || ground.point[1]<foot-.32) break;
      const next=add(ground.point,[0,eyeHeight,0]);
      // Keep shoe/step allowance below the capsule. Head reaches 1.84 m.
      const bottom=[pos[0],foot+.34,pos[2]];
      if(castBody(visit,bottom,sub(next,pos),.22,1.28)) break;
      pos=next;
    }
    return pos;
  }
  return {foldBounds:index?.bounds??[],raycast,surfacesAt,supportAt,walk,eyeHeight,
    sweep:(from,delta,radius)=>castBody(visit,from,delta,radius,0)};
}
