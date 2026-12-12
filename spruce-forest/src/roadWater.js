// A piecewise-linear ground face is submerged wherever its interpolated Y
// is below the water plane. Each pool uses one such plane and one connected
// component. The component must be enclosed by the actual terrain.
function basin(terrain,candidate) {
  const {x,z,softness}=candidate, radius=1.65;
  const nodes=new Map();
  const v=terrain.ground.vertices;
  let bottom=null;
  function node(id) {
    let n=nodes.get(id);
    if(!n) {
      const p=12*id;
      n={id,x:v[p],y:v[p+1],z:v[p+2],nx:v[p+3],ny:v[p+4],nz:v[p+5],u:v[p+6],v:v[p+7],tone:v[p+9],mineral:(v[p+11]-3)*4,faces:[]};
      nodes.set(id,n);
      if(Math.hypot(n.x-x,n.z-z)<.33 && (!bottom || n.y<bottom.y))bottom=n;
    }
    return n;
  }
  terrain.visitGround([x,terrain.groundHeight(x,z),z],[0,0,0],radius,(verts,indices,start,end)=>{
    for(let i=start;i<end;i+=3) {
      const ids=[indices[i],indices[i+1],indices[i+2]];
      if(ids.some(id=>Math.max(Math.abs(v[12*id]-x),Math.abs(v[12*id+2]-z))>radius))continue;
      const face=ids.map(node);
      for(const n of face)n.faces.push(face);
    }
  });
  if(!bottom) return null;
  // In a manifold triangle fan an interior vertex has as many different
  // neighbours as faces. Treat every open boundary as a free outlet.
  for(const n of nodes.values()) {
    const neighbours=new Set(n.faces.flat());neighbours.delete(n);
    n.outlet=neighbours.size!==n.faces.length;
  }
  function flood(level) {
    const reached=new Set([bottom]), queue=[bottom];
    for(let k=0;k<queue.length;k++) {
      const n=queue[k];
      if(n.outlet)return null;
      for(const face of n.faces)for(const other of face) {
        if(other.y<=level && !reached.has(other)) {reached.add(other);queue.push(other);}
      }
    }
    return reached;
  }
  // On linear triangles the first escape saddle is at a vertex height.
  const heights=Array.from(nodes.values(),n=>n.y).filter(y=>y>=bottom.y).sort((a,b)=>a-b);
  let lo=0, hi=heights.length-1;
  while(lo<hi) {
    const mid=(lo+hi)>>1;
    if(flood(heights[mid])) lo=mid+1; else hi=mid;
  }
  const spill=heights[lo], availableDepth=.009+.022*softness;
  let level=Math.min(spill-.004,bottom.y+availableDepth);
  if(level-bottom.y<.010)return null;
  let reached=flood(level);
  if(!reached)return null;
  // An adjacent lower pocket may share this saddle. Limit depth from
  // the lowest point of the connected component in that case.
  for(const n of reached)if(n.y<bottom.y)bottom=n;
  if(level>bottom.y+availableDepth) {
    level=bottom.y+availableDepth;
    reached=flood(level);
  }
  const wetFaces=new Set();
  for(const n of reached)for(const f of n.faces)wetFaces.add(f);
  const verts=[],indices=[];
  let area=0;
  for(const face of wetFaces) {
    const poly=[];
    for(let j=0;j<3;j++) {
      const a=face[j],b=face[(j+1)%3];
      if(a.y<level)poly.push(a);
      if((a.y<level)!==(b.y<level)) {
        const t=(level-a.y)/(b.y-a.y), m=k=>a[k]+t*(b[k]-a[k]);
        poly.push({x:m('x'),y:level,z:m('z'),nx:m('nx'),ny:m('ny'),nz:m('nz'),u:m('u'),v:m('v'),tone:m('tone'),mineral:m('mineral')});
      }
    }
    const first=verts.length/12;
    for(const n of poly)verts.push(n.x,level,n.z,n.nx,n.ny,n.nz,n.u,n.v,level-n.y,n.tone,n.mineral,19);
    for(let j=1;j+1<poly.length;j++) {
      const a=poly[0],b=poly[j],c=poly[j+1];
      area+=Math.abs((b.x-a.x)*(c.z-a.z)-(c.x-a.x)*(b.z-a.z))*.5;
      indices.push(first,first+j,first+j+1);
    }
  }
  if(area<.022 || area>1.55)return null;
  return {vertices:verts,indices,record:{x:bottom.x,z:bottom.z,level,spill,depth:level-bottom.y,area}};
}

export function roadWater(terrain,road) {
  if(!road?.trafficPlan || road.profile!=='woodland')return null;
  const limit=Math.min(terrain.half-1.7,64);
  if(limit<=0)return null;
  const plan=road.trafficPlan({minX:-limit,minZ:-limit,maxX:limit,maxZ:limit});
  const candidates=[];
  for(const line of plan.tyres) {
    const h=line.points.map(p=>terrain.groundHeight(...p));
    for(let k=2;k+2<h.length;k++) {
      if(h[k]>h[k-1] || h[k]>h[k+1] || line.softnesses[k]<.48 || line.strengths[k]<.62)continue;
      const [x,z]=line.points[k];
      if(Math.max(Math.abs(x),Math.abs(z))>limit)continue;
      const rank=(Math.min(h[k-2],h[k+2])-h[k])*line.softnesses[k];
      candidates.push({x,z,rank,softness:line.softnesses[k]});
    }
  }
  candidates.sort((a,b)=>b.rank-a.rank);
  const vertices=[], indices=[], records=[], basins=[];
  for(const c of candidates.slice(0,20)) {
    if(records.some(p=>Math.hypot(c.x-p.x,c.z-p.z)<3.6))continue;
    const pool=basin(terrain,c);
    if(!pool)continue;
    const start=vertices.length/12;
    for(const val of pool.vertices)vertices.push(val);
    for(const id of pool.indices)indices.push(start+id);
    const bounds={minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity};
    for(let i=0;i<pool.vertices.length;i+=12) {
      bounds.minX=Math.min(bounds.minX,pool.vertices[i]); bounds.maxX=Math.max(bounds.maxX,pool.vertices[i]);
      bounds.minZ=Math.min(bounds.minZ,pool.vertices[i+2]); bounds.maxZ=Math.max(bounds.maxZ,pool.vertices[i+2]);
    }
    basins.push({bounds,first:indices.length-pool.indices.length,end:indices.length,record:pool.record});
    records.push({...pool.record,...bounds});
    if(records.length===4)break;
  }
  if(!records.length)return null;
  const mesh=Float32Array.from(vertices),faces=Uint32Array.from(indices);
  // A low point on the far side of the spill saddle may share this height
  // but belong to another catchment. Query the actual clipped water faces.
  function waterAt(x,z) {
    for(const {bounds,first,end,record} of basins) {
      if(x<bounds.minX || x>bounds.maxX || z<bounds.minZ || z>bounds.maxZ)continue;
      for(let j=first;j<end;j+=3) {
        const a=12*faces[j],b=12*faces[j+1],c=12*faces[j+2];
        const ex=mesh[b]-mesh[a],ez=mesh[b+2]-mesh[a+2],fx=mesh[c]-mesh[a],fz=mesh[c+2]-mesh[a+2];
        const dx=x-mesh[a],dz=z-mesh[a+2],det=ex*fz-ez*fx;
        if(Math.abs(det)<1e-14)continue;
        const u=(dx*fz-dz*fx)/det,v=(ex*dz-ez*dx)/det;
        if(u>=-1e-8 && v>=-1e-8 && u+v<=1.00000001)
          return {level:record.level,spill:record.spill,depth:Math.max(0,record.level-terrain.groundHeight(x,z))};
      }
    }
    return null;
  }
  return {vertices:mesh,indices:faces,travelSoilAt:road.sample,records,waterAt};
}

// Bind the resolved basins to this world. A host may reuse its authored
// road field in another scene with a different seed, terrain or disturbance.
export function withRoadWater(field,water) {
  if(!field?.trafficPlan) return field;
  const records=water?.records??[],waterAt=water?.waterAt??(()=>null);
  const pools=({minX,minZ,maxX,maxZ})=>records.filter(b=>
    b.maxX>=minX && b.minX<=maxX && b.maxZ>=minZ && b.minZ<=maxZ).map(b=>({...b}));
  const trafficPlan=bounds=>({...field.trafficPlan(bounds),pools:pools(bounds)});
  const inspect=extent=>({...field.inspect(extent),waterAt,pools,trafficPlan,puddles:records.map(b=>({...b}))});
  return {...field,trafficPlan,waterAt,pools,inspect};
}
