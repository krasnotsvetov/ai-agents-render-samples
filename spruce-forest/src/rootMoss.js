import {makeRootPaths} from './rootPaths.js';
import {rng} from './treeMath.js';
import {DetailMesh, addTurf} from './groundDebris.js';

// Keep just the upward faces of the fractured basal bark. A patch follows
// the displaced bark at close range and the matching coarse shell at distance.
export function basalSurface(wood, growth, material=0,allowShear=false) {
  const {vertices:v,indices}=wood, bins=new Map(), pitch=.10*growth;
  let minY=Infinity,maxY=-Infinity;
  const key=(x,z)=>Math.floor(x/pitch)*1024+Math.floor(z/pitch);
  for(let f=0;f<indices.length;f+=3) {
    const a=12*indices[f], b=12*indices[f+1], c=12*indices[f+2];
    if(v[a+11]!==material || Math.min(v[a+1],v[b+1],v[c+1])>.34*growth) continue;
    const ax=v[a], az=v[a+2], ex=v[b]-ax, ez=v[b+2]-az, fx=v[c]-ax, fz=v[c+2]-az;
    const determinant=ex*fz-ez*fx;
    if(determinant>=-1e-10 && !allowShear)continue;
    minY=Math.min(minY,v[a+1],v[b+1],v[c+1]);maxY=Math.max(maxY,v[a+1],v[b+1],v[c+1]);
    const xs=[ax,v[b],v[c]],zs=[az,v[b+2],v[c+2]];
    const face=[ax,az,v[a+1],ex,ez,fx,fz,v[b+1]-v[a+1],v[c+1]-v[a+1],determinant < -1e-10 ? 1/determinant : 0];
    for(let i=Math.floor(Math.min(...xs)/pitch);i<=Math.floor(Math.max(...xs)/pitch);i++)
      for(let j=Math.floor(Math.min(...zs)/pitch);j<=Math.floor(Math.max(...zs)/pitch);j++) {
        const index=i*1024+j;
        if(!bins.has(index))bins.set(index,[]);
        bins.get(index).push(face);
      }
  }
  const surface=(x,z)=>{
    let top=-Infinity;
    for(const [ax,az,y,ex,ez,fx,fz,ey,fy,inv] of bins.get(key(x,z))??[]) {
      if(!inv)continue;
      const px=x-ax,pz=z-az,a=(px*fz-pz*fx)*inv,b=(ex*pz-ez*px)*inv;
      if(a>=-1e-7 && b>=-1e-7 && a+b<1.0000001)top=Math.max(top,y+a*ey+b*fy);
    }
    return top;
  };
  if(allowShear)surface.sheared=(x,z,sx,sz)=>{
    const x0=x-sx*minY,x1=x-sx*maxY,z0=z-sz*minY,z1=z-sz*maxY;
    let top=-Infinity;
    // Search the bins crossed by the inverse-sheared world vertical ray.
    // Intersect in projected XZ; a formerly vertical face can now face up.
    for(let i=Math.floor(Math.min(x0,x1)/pitch);i<=Math.floor(Math.max(x0,x1)/pitch);i++)
      for(let j=Math.floor(Math.min(z0,z1)/pitch);j<=Math.floor(Math.max(z0,z1)/pitch);j++)
        for(const [ax,az,y,ex,ez,fx,fz,ey,fy] of bins.get(i*1024+j)??[]) {
          const ux=ex+sx*ey,uz=ez+sz*ey,vx=fx+sx*fy,vz=fz+sz*fy,det=ux*vz-uz*vx;
          if(det>=-1e-10)continue;
          const px=x-ax-sx*y,pz=z-az-sz*y,a=(px*vz-pz*vx)/det,b=(ux*pz-uz*px)/det;
          if(a>=-1e-7 && b>=-1e-7 && a+b<1.0000001)top=Math.max(top,y+a*ey+b*fy);
        }
    return top;
  };
  return surface;
}

export function rootMoss(tiers,seed,growth,surfaces) {
  if(growth<.65)return null;
  surfaces??=tiers.map(wood=>basalSurface(wood,growth));
  const meshes=tiers.map(()=>new DetailMesh());
  const random=rng(seed^0x2d04c33a),roots=makeRootPaths(seed).roots;
  for(const root of roots) {
    if(root.order || !root.major)continue;
    const side=random()<.5?1:-1,offset=.13+.33*random();
    const start=.05+.10*random(),end=.31+.41*random(),step=.06+.06*random();
    for(let t=start;t<end;t+=step) {
      const sample=root.points[Math.floor(t*(root.points.length-1))];
      const prng=rng(4294967296*random()),width=sample.width*growth;
      const yaw=Math.atan2(sample.z,sample.x);
      const x=sample.x*growth-side*Math.sin(yaw)*width*offset;
      const z=sample.z*growth+side*Math.cos(yaw)*width*offset;
      const ys=surfaces.map(h=>h(x,z));
      if(ys.some(y=>!(y>-.01*growth && y<.29*growth)))continue;
      const length=growth*(.12+.17*prng()),r=length*.55;
      const shapeSeed=prng()*4294967296;
      // Use the same specimens on both representations. Reject steep or
      // clipped margins on either support shell before creating both copies.
      let stable=true;
      for(let i=0;i<12 && stable;i++) {
        const angle=i*Math.PI/6,dx=r*Math.cos(angle),dz=r*Math.sin(angle)*.8;
        const ax=x+dx*Math.cos(yaw)-dz*Math.sin(yaw),az=z+dx*Math.sin(yaw)+dz*Math.cos(yaw);
        stable=surfaces.every((h,k)=>Math.abs(h(ax,az)-ys[k])<.115*growth);
      }
      if(!stable)continue;
      const starts=meshes.map(m=>[m.vertices.length,m.indices.length]);
      for(let k=0;k<tiers.length;k++) {
        function h(qx,qz) {
          const value=surfaces[k](qx,qz);
          if(Number.isFinite(value))return value;
          stable=false;return ys[k];
        }
        addTurf(meshes[k],x,z,h,rng(shapeSeed),yaw,length,true);
      }
      if(!stable)meshes.forEach((m,k)=>{
        [m.vertices.length,m.indices.length]=starts[k];
      });
    }
  }
  return meshes[0].indices.length?meshes.map(m=>m.finish()):null;
}
