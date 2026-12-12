// Refine coarse faces inside planting footprints. Cache the shared edge
// midpoints and stitch coarse neighbours to every finer boundary vertex.
// Store the subtriangles per original face for exact ground-height queries.
export function refinePlantingTerrain(baseVertices, baseIndices, gridIndexCount, targetEdge, sample, tileSize = 0, strengthAt = null, retainFace = null, physicalSurround = false, imprint = null, travelMetric = null, fitTileBounds = false, folds = null) {
  const baseCount = baseVertices.length / 12;
  const pages = [], pageVerts = 4096;
  let count = baseCount;
  function location(id) {
    if (id < baseCount) return [baseVertices, id * 12];
    const local = id - baseCount;
    return [pages[Math.floor(local / pageVerts)], (local % pageVerts) * 12];
  }
  const splitEdges = new Map(), leaves = [];
  let indices = [];
  const first = new Uint32Array(gridIndexCount / 3 + 1);
  const keyOf = (a,b) => Math.min(a,b) * 0x4000000 + Math.max(a,b);
  function vertex(x,z,parents) {
    const i = count++, local = i - baseCount, offset = local % pageVerts;
    if (offset === 0) pages.push(new Float32Array(pageVerts*12));
    const page=pages[pages.length-1];
    if(!parents) sample(page,offset,x,z);
    else {
      const corners=parents.map(location), o=12*offset;
      for(let k=0;k<12;k++) {
        let sum=0;
        for(const [v,i] of corners) sum+=v[i+k];
        page[o+k]=sum/corners.length;
      }
    }
    return i;
  }
  function midpoint(a,b,linear) {
    const key = keyOf(a,b);
    const cached = splitEdges.get(key);
    if (cached !== undefined) return cached;
    const [va, ia] = location(a), [vb, ib] = location(b);
    const i = vertex((va[ia]+vb[ib])*.5,(va[ia+2]+vb[ib+2])*.5,linear ? [a,b] : null);
    splitEdges.set(key,i);
    return i;
  }
  // Split the longest edge in the local wheel frame. Thin cut walls need
  // several samples across their width but persist much farther along travel.
  // The split-edge table below stitches this to every neighbouring triangle.
  function divideTravel(a,b,c,metric) {
    const [va,ia]=location(a),[vb,ib]=location(b),[vc,ic]=location(c);
    const length=(v,i,w,j)=>{
      const dx=w[j]-v[i],dz=w[j+2]-v[i+2];
      const along=(dx*metric.tx+dz*metric.tz)*metric.invAlong;
      const across=(dx*metric.tz-dz*metric.tx)*metric.invAcross;
      return along*along+across*across;
    };
    const ab=length(va,ia,vb,ib),bc=length(vb,ib,vc,ic),ca=length(vc,ic,va,ia);
    if(Math.max(ab,bc,ca)<=1) {leaves.push(a,b,c);return;}
    let u=a,v=b,w=c;
    if(bc>ab && bc>=ca) {u=b;v=c;w=a;}
    else if(ca>ab && ca>bc) {u=c;v=a;w=b;}
    const m=midpoint(u,v,false);
    divideTravel(u,m,w,metric);
    divideTravel(m,v,w,metric);
  }
  function divide(a,b,c,edge,cx,cz,linear=false) {
    if(edge<=(linear ? imprint.targetEdge(cx,cz,edge) : targetEdge(cx,cz,edge))) {
      const metric=!linear && edge>.032 && edge<=.39 && travelMetric?.(cx,cz);
      if(metric) divideTravel(a,b,c,metric);
      else leaves.push(a,b,c);
      return;
    }
    const ab=midpoint(a,b,linear),bc=midpoint(b,c,linear),ca=midpoint(c,a,linear);
    for(const [i,j,k,corner] of [[a,ab,ca,a],[ab,b,bc,b],[ca,bc,c,c]]) {
      const [v,o]=location(corner);
      divide(i,j,k,edge*.5,(cx+v[o])*.5,(cz+v[o+2])*.5,linear);
    }
    divide(ab,bc,ca,edge*.5,cx,cz,linear);
  }
  for (let i=0;i<gridIndexCount;i+=3) {
    first[i/3]=leaves.length;
    const a=baseIndices[i],b=baseIndices[i+1],c=baseIndices[i+2];
    const x=(baseVertices[a*12]+baseVertices[b*12]+baseVertices[c*12])/3;
    const z=(baseVertices[a*12+2]+baseVertices[b*12+2]+baseVertices[c*12+2])/3;
    const edge=Math.max(Math.abs(baseVertices[a*12]-baseVertices[b*12]),
      Math.abs(baseVertices[a*12+2]-baseVertices[b*12+2]));
    divide(a,b,c,edge,x,z);
  }
  first[first.length-1]=leaves.length;
  // Stitch the occasional transition face to all subdivisions on its edge.
  const ring=[];
  function appendEdge(a,b) {
    const m=splitEdges.get(keyOf(a,b));
    if(m===undefined) { ring.push(a); return; }
    appendEdge(a,m); appendEdge(m,b);
  }
  function stitch(source,start,end,linear=false) {
    for(let i=start;i<end;i+=3) {
      const a=source[i],b=source[i+1],c=source[i+2];
      if(!splitEdges.has(keyOf(a,b))&&!splitEdges.has(keyOf(b,c))&&!splitEdges.has(keyOf(c,a))) {
        indices.push(a,b,c); continue;
      }
      ring.length=0; appendEdge(a,b); appendEdge(b,c); appendEdge(c,a);
      const [va,ia]=location(a),[vb,ib]=location(b),[vc,ic]=location(c);
      const center=vertex((va[ia]+vb[ib]+vc[ic])/3,(va[ia+2]+vb[ib+2]+vc[ic+2])/3,linear ? [a,b,c] : null);
      for(let j=0;j<ring.length;j++) indices.push(ring[j],ring[(j+1)%ring.length],center);
    }
  }
  for(let f=0;f<first.length-1;f++) {
    const start=first[f],end=first[f+1];
    first[f]=indices.length;
    stitch(leaves,start,end);
  }
  first[first.length-1]=indices.length;

  // Carve into the *finished* road, soil and planting triangles. New
  // vertices inherit their parent plane and substrate. Subdivision alone
  // cannot reveal fresh noise beside the cut or change the grade of a rut.
  if(imprint) {
    leaves.length=0;
    const source=indices, changed=new Map();
    const spacing=Math.abs(baseVertices[12]-baseVertices[0]);
    for(let f=0;f<first.length-1;f++) {
      const o=3*f,a=12*baseIndices[o],b=12*baseIndices[o+1],c=12*baseIndices[o+2];
      const x=(baseVertices[a]+baseVertices[b]+baseVertices[c])/3;
      const z=(baseVertices[a+2]+baseVertices[b+2]+baseVertices[c+2])/3;
      if(!Number.isFinite(imprint.targetEdge(x,z,spacing))) continue;
      const start=leaves.length;
      for(let i=first[f];i<first[f+1];i+=3) {
        const a=source[i],b=source[i+1],c=source[i+2];
        const [va,ia]=location(a),[vb,ib]=location(b),[vc,ic]=location(c);
        const ax=va[ia],bx=vb[ib],cx=vc[ic],az=va[ia+2],bz=vb[ib+2],cz=vc[ic+2];
        const edge=Math.max(Math.max(ax,bx,cx)-Math.min(ax,bx,cx),Math.max(az,bz,cz)-Math.min(az,bz,cz));
        divide(a,b,c,edge,(ax+bx+cx)/3,(az+bz+cz)/3,true);
      }
      changed.set(f,[start,leaves.length]);
    }
    indices=[];
    for(let f=0;f<first.length-1;f++) {
      const start=first[f],end=first[f+1],range=changed.get(f);
      first[f]=indices.length;
      if(range) stitch(leaves,range[0],range[1],true);
      else stitch(source,start,end,true);
    }
    first[first.length-1]=indices.length;
  }
  // The perimeter of the playable grid is also the inner edge of the first
  // surround ring. Subdivide the adjacent ring face along the very same IDs.
  // Map old offsets to the stitched buffer for height and collision queries.
  let surroundIndices=baseIndices.subarray(gridIndexCount), surroundStarts=null;
  if(retainFace) {
    const stitched=[];
    surroundStarts=new Uint32Array(surroundIndices.length/3+1);
    for(let i=0;i<surroundIndices.length;i+=3) {
      surroundStarts[i/3]=stitched.length;
      const tri=surroundIndices.subarray(i,i+3);
      let edge=-1;
      for(let k=0;k<3;k++) {
        if(splitEdges.has(keyOf(tri[k],tri[(k+1)%3]))) {edge=k;break;}
      }
      if(edge<0) {stitched.push(tri[0],tri[1],tri[2]);continue;}
      const a=tri[edge],b=tri[(edge+1)%3],c=tri[(edge+2)%3];
      ring.length=0;appendEdge(a,b);ring.push(b);
      for(let k=1;k<ring.length;k++) stitched.push(ring[k-1],ring[k],c);
    }
    surroundStarts[surroundStarts.length-1]=stitched.length;
    surroundIndices=Uint32Array.from(stitched);
  }
  const surroundOffset=i=>indices.length+(surroundStarts ?
    surroundStarts[(i-gridIndexCount)/3] : i-gridIndexCount);
  // Distant tile interiors use the baseline grid. Their boundary follows
  // every fine edge sample, so either neighbour can choose either mesh.
  let render;
  if(tileSize) {
    const steps=Math.round(Math.sqrt(gridIndexCount/6));
    const cells=Math.max(2,Math.round(tileSize/Math.abs(baseVertices[12]-baseVertices[0])));
    const data=[],ranges=[];
    const roadFaces=new Set(), roadEdges=new Set();
    if(retainFace) for(let f=0;f<gridIndexCount;f+=3) {
      const a=baseIndices[f],b=baseIndices[f+1],c=baseIndices[f+2];
      if(!retainFace((baseVertices[12*a]+baseVertices[12*b]+baseVertices[12*c])/3,
                     (baseVertices[12*a+2]+baseVertices[12*b+2]+baseVertices[12*c+2])/3)) continue;
      roadFaces.add(f);
      for(const [u,v] of [[a,b],[b,c],[c,a]]) roadEdges.add(keyOf(u,v));
    }
    for(let j=0;j<steps;j+=cells) for(let i=0;i<steps;i+=cells) {
      const right=Math.min(steps,i+cells),top=Math.min(steps,j+cells);
      const x0=baseVertices[i*12],x1=baseVertices[right*12];
      const z0=baseVertices[j*(steps+1)*12+2],z1=baseVertices[top*(steps+1)*12+2];
      const bounds={center:[(x0+x1)/2,0,(z0+z1)/2],extent:[(x1-x0)/2,1,(z1-z0)/2]};
      const start=data.length;
      for(let y=j;y<top;y++) {
        const f=2*(y*steps+i),end=first[f+2*(right-i)];
        for(let k=first[f];k<end;k++) data.push(indices[k]);
      }
      const coarse=data.length;
      ranges.push({...bounds,firstIndex:start,count:coarse-start});
      for(let y=j;y<top;y++) for(let x=i;x<right;x++) for(let h=0;h<2;h++) {
        const f=6*(y*steps+x)+3*h;
        const a=baseIndices[f],b=baseIndices[f+1],c=baseIndices[f+2];
        // A coarse road tile still needs both wheel tracks. Keep its narrow
        // road strip at the same resolution as the contact surface.
        if(roadFaces.has(f)) {
          for(let k=first[f/3];k<first[f/3+1];k++) data.push(indices[k]);
          continue;
        }
        ring.length=0;
        for(const [u,v] of [[a,b],[b,c],[c,a]]) {
          const ax=baseVertices[12*u],az=baseVertices[12*u+2];
          const bx=baseVertices[12*v],bz=baseVertices[12*v+2];
          if((ax===bx&&(ax===x0||ax===x1))||(az===bz&&(az===z0||az===z1))||
             roadEdges.has(keyOf(u,v))) appendEdge(u,v);
          else ring.push(u);
        }
        if(ring.length===3) data.push(a,b,c);
        else {
          const m=vertex((baseVertices[12*a]+baseVertices[12*b]+baseVertices[12*c])/3,
            (baseVertices[12*a+2]+baseVertices[12*b+2]+baseVertices[12*c+2])/3);
          // The fine triangle fan supplies normals for existing vertices.
          // This centre belongs only to the simplified far surface.
          const [v,o]=location(m);
          for(let k=3;k<6;k++) v[o+k]=(baseVertices[12*a+k]+baseVertices[12*b+k]+baseVertices[12*c+k])/3;
          for(let k=0;k<ring.length;k++) data.push(ring[k],ring[(k+1)%ring.length],m);
        }
      }
      ranges.push({...bounds,firstIndex:coarse,count:data.length-coarse});
    }
    const start=data.length;
    for(const vertex of surroundIndices) data.push(vertex);
    ranges.push({firstIndex:start,count:data.length-start});
    render={indices:Uint32Array.from(data),ranges};
  }
  const idx = new Uint32Array(indices.length+surroundIndices.length);
  idx.set(indices); idx.set(surroundIndices,indices.length);
  const vertices = new Float32Array(count*12);
  vertices.set(baseVertices);
  let offset = baseCount*12;
  for (const page of pages) {
    const n = Math.min(page.length,vertices.length-offset);
    vertices.set(page.subarray(0,n),offset); offset+=n;
  }
  if(imprint) {
    for(let id=0;id<count;id++) imprint.stamp(vertices,12*id);
  }
  let foldBounds=null;
  const bankMaterial=folds?.some(f=>f.map.materialByte) ? new Uint8Array(count) : null;
  if(folds) {
    const spacing=Math.abs(baseVertices[12]-baseVertices[0]);
    // Include the unfurled cell and its incident faces for both support
    // queries and broad-phase sweeps through the projected triangles.
    foldBounds=folds.map(({chart:{bounds:b}})=>({id:b.id,minX:b.minX-2*spacing,maxX:b.maxX+2*spacing,
      minZ:b.minZ-2*spacing,maxZ:b.maxZ+2*spacing}));
    for(let i=0;i<vertices.length;i+=12) {
      const x=vertices[i],y=vertices[i+1],z=vertices[i+2];
      for(const {chart,map} of folds) {
        const b=chart.bounds;
        if(x<b.minX || x>b.maxX || z<b.minZ || z>b.maxZ)continue;
        const world=map(x,y,z);
        if(!world)continue;
        vertices.set(world,i);
        if(map.materialByte) bankMaterial[i/12]=map.materialByte(x,z);
        vertices[i+10]*=map.openness(x,z);
        break;
      }
    }
  }
  if(imprint || fitTileBounds) {
    // Fine and distant ranges share a culling box. Include every drawn
    // vertex after displacement, including the distant triangle fan.
    if(render) for(let i=0;i<render.ranges.length-1;i+=2) {
      const near=render.ranges[i],far=render.ranges[i+1];
      let lo=Infinity,hi=-Infinity;
      const displaced=foldBounds?.some(b=>Math.abs(near.center[0]-(b.maxX+b.minX)*.5)<=near.extent[0]+(b.maxX-b.minX)*.5 &&
        Math.abs(near.center[2]-(b.maxZ+b.minZ)*.5)<=near.extent[2]+(b.maxZ-b.minZ)*.5);
      let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
      for(let j=near.firstIndex;j<far.firstIndex+far.count;j++) {
        const o=12*render.indices[j],h=vertices[o+1];
        if(displaced) {
          minX=Math.min(minX,vertices[o]);maxX=Math.max(maxX,vertices[o]);
          minZ=Math.min(minZ,vertices[o+2]);maxZ=Math.max(maxZ,vertices[o+2]);
        }
        lo=Math.min(lo,h);hi=Math.max(hi,h);
      }
      if(displaced) {
        near.center[0]=(minX+maxX)*.5;near.extent[0]=(maxX-minX)*.5+.001;
        near.center[2]=(minZ+maxZ)*.5;near.extent[2]=(maxZ-minZ)*.5+.001;
      }
      near.center[1]=(lo+hi)*.5;
      near.extent[1]=(hi-lo)*.5+.001;
    }
  }
  // Area-weighted geometric normals resolve the side banks even when a
  // narrow strip crosses from a dense patch into a surrounding coarse cell.
  const normals = new Float32Array(count*3);
  const normalIndices=physicalSurround ? idx.length : indices.length;
  const gridVertices=(Math.round(Math.sqrt(gridIndexCount/6))+1)**2;
  for (let i=0;i<normalIndices;i+=3) {
    const a=idx[i]*12,b=idx[i+1]*12,c=idx[i+2]*12;
    const ux=vertices[b]-vertices[a],uy=vertices[b+1]-vertices[a+1],uz=vertices[b+2]-vertices[a+2];
    const vx=vertices[c]-vertices[a],vy=vertices[c+1]-vertices[a+1],vz=vertices[c+2]-vertices[a+2];
    const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
    for (let j=i;j<i+3;j++) {
      const o=3*idx[j]; normals[o]+=nx; normals[o+1]+=ny; normals[o+2]+=nz;
    }
  }
  for(let id=0;id<count;id++) {
    const i=id*12,j=id*3,x=vertices[i],z=vertices[i+2];
    if (id<baseCount && !(physicalSurround && id>=gridVertices) && targetEdge(x,z)===Infinity && !Number.isFinite(imprint?.targetEdge(x,z))) continue;
    const n=Math.hypot(normals[j],normals[j+1],normals[j+2]);
    if(n>0) {
      const strength=(physicalSurround && id>=gridVertices && id<baseCount) || Number.isFinite(imprint?.targetEdge(x,z)) ? 1 : strengthAt?.(x,z) ?? 1;
      for(let k=0;k<3;k++) {
        const fine=normals[j+k]/n, old=vertices[i+3+k];
        vertices[i+3+k]=strength>=1 ? fine : old+strength*(fine-old);
      }
    }
  }
  // Evaluate the final triangle plane. Near shared edges choose the face
  // with the smallest extrapolation to account for float32 coordinates.
  function height(face,x,z) {
    let best=-Infinity, y=0;
    for(let i=first[face];i<first[face+1];i+=3) {
      const a=idx[i]*12,b=idx[i+1]*12,c=idx[i+2]*12;
      const ux=vertices[b]-vertices[a],uz=vertices[b+2]-vertices[a+2];
      const vx=vertices[c]-vertices[a],vz=vertices[c+2]-vertices[a+2];
      const dx=x-vertices[a],dz=z-vertices[a+2],det=ux*vz-uz*vx;
      const u=(dx*vz-dz*vx)/det,v=(ux*dz-uz*dx)/det,w=1-u-v;
      const inside=Math.min(w,u,v);
      if(inside>best) {
        y=w*vertices[a+1]+u*vertices[b+1]+v*vertices[c+1];
        if(inside>=-1e-8) return y;
        best=inside;
      }
    }
    return y;
  }
  const isSplit = face => first[face+1]-first[face] > 3;
  const visitFaces = (firstFace,endFace,visit) => visit(vertices,idx,first[firstFace],first[endFace]);
  return {vertices,indices:idx,height,render,isSplit,visitFaces,surroundOffset,foldBounds,bankMaterial};
}
