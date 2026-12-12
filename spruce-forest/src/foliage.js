import { atlasSize, makeProjectionPlan, makeSprayModel, sprayLength, sprayWidth, sprayScaffolds, shortSprayVariant, variantCount } from './foliage-model.js';

const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const normalized=a=>{const s=1/(Math.hypot(...a)||1);return [a[0]*s,a[1]*s,a[2]*s];};

function projectionSurface(model, projection, sections, patch, curve=null) {
  const {u,v,n,bounds,tile}=projection;
  const [u0,u1,v0,v1]=bounds;
  // Fit a skinned polygon to the projected shoot. Each strip covers every needle
  // in its two neighboring bins while following the local mean tissue depth.
  const data=model.vertices;
  let first=Infinity,last=-Infinity;
  for(let i=0;i<data.length;i+=12){
    const t=data[i]*v[0]+data[i+1]*v[1]+data[i+2]*v[2];
    first=Math.min(first,t);last=Math.max(last,t);
  }
  first-=0.002;last+=0.002;
  const bins=Array.from({length:sections},()=>({
    lo:Infinity,hi:-Infinity,near:Infinity,far:-Infinity,count:0,
    u:0,v:0,d:0,uu:0,uv:0,vv:0,ud:0,vd:0
  }));
  for(let i=0;i<data.length;i+=12){
    const x=data[i],y=data[i+1],z=data[i+2];
    const s=x*u[0]+y*u[1]+z*u[2],t=x*v[0]+y*v[1]+z*v[2];
    const bin=bins[Math.min(sections-1,Math.floor(sections*(t-first)/(last-first)))];
    bin.lo=Math.min(bin.lo,s);bin.hi=Math.max(bin.hi,s);
    const d=x*n[0]+y*n[1]+z*n[2];
    bin.near=Math.min(bin.near,d);bin.far=Math.max(bin.far,d);
    bin.count++;bin.u+=s;bin.v+=t;bin.d+=d;
    bin.uu+=s*s;bin.uv+=s*t;bin.vv+=t*t;bin.ud+=s*d;bin.vd+=t*d;
  }
  const vertices=[],indices=[];
  const columns=2;
  for(let j=0;j<=sections;j++) {
    const a=bins[Math.max(0,j-1)],b=bins[Math.min(sections-1,j)];
    const left=Math.min(a.lo,b.lo)-0.002,right=Math.max(a.hi,b.hi)+0.002;
    const t=first+(last-first)*j/sections;
    // Fit depth over both projection coordinates in the two adjacent bins.
    // The branch origin and a pendant sister shoot can lie well apart in
    // depth even where their silhouettes overlap in the baked photograph.
    const count=a.count+b.count,meanU=(a.u+b.u)/count,meanV=(a.v+b.v)/count;
    let meanD=(a.d+b.d)/count;
    if(curve) {
      // The projection's V axis faces the root, so the woody centerline is
      // monotonic along -V. Find the tissue depth at this strip row.
      let lo=0,hi=1;
      for(let k=0;k<10;k++) {
        const f=(lo+hi)*.5,p=curve.at(f);
        if(p[0]*v[0]+p[1]*v[1]+p[2]*v[2]>t)lo=f;else hi=f;
      }
      const p=curve.at((lo+hi)*.5);
      meanD=p[0]*n[0]+p[1]*n[1]+p[2]*n[2];
    }
    const uu=(a.uu+b.uu)/count-meanU*meanU+.000004;
    const vv=(a.vv+b.vv)/count-meanV*meanV+.000004;
    const uv=(a.uv+b.uv)/count-meanU*meanV;
    const ud=(a.ud+b.ud)/count-meanU*meanD,vd=(a.vd+b.vd)/count-meanV*meanD;
    const det=uu*vv-uv*uv;
    const slopeU=(ud*vv-vd*uv)/det,slopeV=(vd*uu-ud*uv)/det;
    const near=Math.min(a.near,b.near),far=Math.max(a.far,b.far);
    for(let i=0;i<columns;i++){
      const f=i/(columns-1),s=left+(right-left)*f;
      const d=sections===1 && !projection.axial ? Math.min(far,Math.max(near,meanD+slopeU*(s-meanU)+slopeV*(t-meanV))) : meanD;
      const coordU=(tile.x+(s-u0)/(u1-u0)*tile.w)/atlasSize;
      const coordV=(tile.y+(t-v0)/(v1-v0)*tile.h)/atlasSize;
      vertices.push(s*u[0]+t*v[0]+d*n[0],s*u[1]+t*v[1]+d*n[1],s*u[2]+t*v[2]+d*n[2],...n,coordU,coordV,1,1,1,5+16*patch);
      if(i+1<columns && j<sections){
        const a=j*columns+i;
        indices.push(a,a+1,a+columns,a+1,a+columns+1,a+columns);
      }
    }
  }
  return {vertices:Float32Array.from(vertices),indices:Uint32Array.from(indices)};
}

function projectedStem(group) {
  const {mesh,source}=group;
  // Mothers retain their exact fitted surfaces at every birth site. Only a
  // terminal twig without descendants can safely discard longitudinal rings.
  if(source.kind<2)return {
    vertices:mesh.vertices.subarray(0,source.woodVertices*12),
    indices:mesh.indices.subarray(0,source.woodIndices)
  };
  const vertices=[],indices=[];
  // The finest twig has six segments and eight sides in its full version.
  for(let row=0;row<=6;row+=3)for(let k=0;k<=8;k+=2) {
    const offset=12*(row*9+k);
    vertices.push(...mesh.vertices.subarray(offset,offset+12));
    const a=vertices.length/12-1;
    if(row<6&&k<8)indices.push(a,a+1,a+5,a+1,a+6,a+5);
  }
  indices.push(0,2,1,0,3,2,10,11,12,10,12,13);
  return {vertices:Float32Array.from(vertices),indices:Uint32Array.from(indices)};
}

export function mergeMeshes(meshes) {
  const vertices=new Float32Array(meshes.reduce((sum,m)=>sum+m.vertices.length,0));
  const indices=new Uint32Array(meshes.reduce((sum,m)=>sum+m.indices.length,0));
  let v=0,i=0;
  for(const m of meshes){
    const base=v/12;
    vertices.set(m.vertices,v);
    for(let k=0;k<m.indices.length;k++)indices[i++]=base+m.indices[k];
    v+=m.vertices.length;
  }
  return {vertices,indices};
}

function shootBounds(meshes) {
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(const mesh of meshes)for(let i=0;i<mesh.vertices.length;i+=12)for(let k=0;k<3;k++) {
    const p=mesh.vertices[i+k];
    lo[k]=Math.min(lo[k],p);hi[k]=Math.max(hi[k],p);
  }
  return {center:lo.map((x,k)=>(x+hi[k])*.5),extent:lo.map((x,k)=>(hi[k]-x)*.5)};
}

// Keep the main shoot and six consecutive sets of lateral forks as separate
// index ranges in both solid tiers and their matching axial projection.
export const shootRegionCount=7;
function shootRanges(detail,compact,axial,axisStarts) {
  const count=detail.groups.length,cuts=[0,1];
  for(let i=1;i<shootRegionCount;i++)cuts.push(1+Math.ceil(i*(count-1)/(shootRegionCount-1)));
  for(const mesh of [detail,compact,axial])mesh.ranges=[];
  for(let i=0;i<cuts.length-1;i++) {
    const start=cuts[i],end=cuts[i+1];
    const sources=[];
    for(const mesh of [detail,compact]) {
      const first=mesh.groups[start],last=mesh.groups[end-1];
      sources.push({vertices:mesh.vertices.subarray(first.firstVertex*12,(last.firstVertex+last.vertexCount)*12)});
      mesh.ranges.push({firstIndex:first.firstIndex,count:last.firstIndex+last.indexCount-first.firstIndex,
        firstVertex:first.firstVertex,vertexCount:last.firstVertex+last.vertexCount-first.firstVertex});
    }
    const a=axisStarts[start],b=axisStarts[end];
    const box=shootBounds(sources);
    const cardBox=shootBounds([{vertices:axial.vertices.subarray(a.vertex*12,b.vertex*12)}]);
    // Transparent corners of the projection belong to the frustum bound,
    // while only actual needles can justify promoting this range to solids.
    box.drawExtent=box.extent.map((e,k)=>Math.max(e,
      Math.abs(cardBox.center[k]-box.center[k])+cardBox.extent[k]));
    axial.ranges.push({firstIndex:a.index,count:b.index-a.index});
    for(const mesh of [detail,compact,axial])Object.assign(mesh.ranges[i],box);
  }
}

let library;
function makeLibrary() {
  if(library)return library;
  const detailMeshes=[],compactMeshes=[],axisMeshes=[],cardMeshes=[],coarseMeshes=[],bounds=[];
  for(let v=0;v<variantCount;v++) {
    const detail=makeSprayModel(v);
    detailMeshes.push(detail);
    const compact=makeSprayModel(v,true);
    compactMeshes.push(compact);
    bounds.push(shootBounds([detail,compact]));
    const plan=makeProjectionPlan(detail,v);
    const mid=[],coarse=[];
    for(let i=0;i<plan.parts.length;i++) {
      const p=plan.parts[i];
      // Angular pairs now represent individual boughlets and their forks.
      // Both follow the same physical twig when viewed along a silhouette.
      mid.push(projectionSurface(p.mesh,p.views[0],i===0?3:1,i*2+1));
      mid.push(projectionSurface(p.mesh,p.views[1],i===0?3:1,i*2+2));
    }
    const views=plan.whole.views;
    coarse.push(projectionSurface(detail,views[0],2,47));
    coarse.push(projectionSurface(detail,views[1],1,48));
    coarse.push(projectionSurface(detail,views[2],1,49));
    const axes=[],axisStarts=[];
    let nextGroup=0,axisVertices=0,axisIndices=0;
    for(const [j,g] of plan.axes.entries()) {
      if(g.source.firstVertex===detail.groups[nextGroup]?.firstVertex) {
        axisStarts.push({vertex:axisVertices,index:axisIndices});nextGroup++;
      }
      const firstMesh=axes.length;
      axes.push(projectedStem(g));
      for(let side=0;side<2;side++) {
        axes.push(projectionSurface(g.mesh,g.views[side],j===0?3:2,128+2*j+side,g.source.curve));
      }
      for(let k=firstMesh;k<axes.length;k++) {
        axisVertices+=axes[k].vertices.length/12;axisIndices+=axes[k].indices.length;
      }
    }
    axisStarts.push({vertex:axisVertices,index:axisIndices});
    const axial=mergeMeshes(axes);
    shootRanges(detail,compact,axial,axisStarts);
    axisMeshes.push(axial);
    cardMeshes.push(mergeMeshes(mid));
    coarseMeshes.push(mergeMeshes(coarse));
  }
  library={detailMeshes,compactMeshes,axisMeshes,cardMeshes,coarseMeshes,bounds};
  return library;
}

function instance(s,index,bounds,p=s.pos) {
  const d=normalized(s.dir),x=normalized(cross(s.up||[0,1,0],d));
  const y=cross(d,x);
  const seed=(s.seed??s.variation??index)>>>0;
  const hashed=Math.imul(seed^(seed>>>16),0x45d9f3b)>>>0;
  // Assign young shoots to a smaller scaffold independently of camera/LOD.
  // Overlapping size classes preserve variation across retained annual growth.
  const effectiveLength=sprayLength*Math.sqrt(s.width/sprayWidth*s.length/sprayLength);
  const young=Math.max(0,Math.min(1,(.515-effectiveLength)/.13));
  const vigor=Number.isFinite(s.vigor)?Math.max(0,Math.min(1,s.vigor)):0.75;
  const exposure=Math.max(0,Math.min(1,(vigor-.48)/.52));
  const foliageType=(hashed&4095)/4096;
  const sunProbability=.12+.48*exposure,shadeProbability=.15+.50*(1-exposure);
  const mature=foliageType<sunProbability?1:foliageType<sunProbability+shadeProbability?0:2;
  // A geometric mean can classify a long narrow flush as a small shoot.
  // Limit stretch along each independent axis so that a millimetre-scale
  // scan remains a millimetre-scale blade on the broadest branches.
  const short=sprayScaffolds[shortSprayVariant];
  const shortStretch=Math.max(s.length/short.length,s.width/short.width);
  const matureStretch=Math.max(s.length/sprayLength,s.width/sprayWidth);
  const youngWeight=young*Math.max(0,Math.min(1,(1.22-shortStretch)/.13));
  const variant=matureStretch>1.24?2:((hashed>>>12)%1021)/1021<youngWeight?shortSprayVariant:mature;
  const scaffold=sprayScaffolds[variant];
  const sz=s.length/scaffold.length,sx=s.width/scaffold.width,sy=Math.sqrt(sx*sz);
  const matrix=new Float32Array([
    x[0]*sx,x[1]*sx,x[2]*sx,0,
    y[0]*sy,y[1]*sy,y[2]*sy,0,
    d[0]*sz,d[1]*sz,d[2]*sz,0,
    p[0],p[1],p[2],1
  ]);
  const tint=(0.89+0.14*((hashed>>>8)%127)/126)*(0.82+0.22*vigor);
  const center=p.map((v,i)=>v+d[i]*s.length*0.5);
  const radius=Math.hypot(0.55*s.length,0.54*s.width,0.10*sy);
  const box=bounds[variant];
  const needleCenter=transformed(matrix,box.center,true);
  const halfExtent=[sx,sy,sz].map((scale,k)=>scale*box.extent[k]);
  return {pos:p,center,radius,variant,matrix,tint,needleCenter,halfExtent,layer:hashed&65535};
}

function bakeInstances(meshes,sprays) {
  let vertexFloats=0,indexCount=0;
  for(const s of sprays){const m=meshes[s.variant];vertexFloats+=m.vertices.length;indexCount+=m.indices.length;}
  const vertices=new Float32Array(vertexFloats),indices=new Uint32Array(indexCount);
  let dst=0,di=0;
  for(const s of sprays){
    const model=meshes[s.variant],m=s.matrix;
    const v=model.vertices,base=dst/12;
    const ax=1/(m[0]*m[0]+m[1]*m[1]+m[2]*m[2]);
    const ay=1/(m[4]*m[4]+m[5]*m[5]+m[6]*m[6]);
    const az=1/(m[8]*m[8]+m[9]*m[9]+m[10]*m[10]);
    for(let i=0;i<v.length;i+=12){
      const x=v[i],y=v[i+1],z=v[i+2];
      const nx=v[i+3]*ax,ny=v[i+4]*ay,nz=v[i+5]*az;
      vertices[dst]=m[0]*x+m[4]*y+m[8]*z+m[12];
      vertices[dst+1]=m[1]*x+m[5]*y+m[9]*z+m[13];
      vertices[dst+2]=m[2]*x+m[6]*y+m[10]*z+m[14];
      const a=m[0]*nx+m[4]*ny+m[8]*nz,b=m[1]*nx+m[5]*ny+m[9]*nz,c=m[2]*nx+m[6]*ny+m[10]*nz;
      const inv=1/Math.hypot(a,b,c);
      vertices[dst+3]=a*inv;vertices[dst+4]=b*inv;vertices[dst+5]=c*inv;
      vertices[dst+6]=v[i+6];vertices[dst+7]=v[i+7];
      vertices[dst+8]=s.tint;vertices[dst+9]=s.tint;vertices[dst+10]=s.tint;
      vertices[dst+11]=5+16*((s.layer+251*(v[i+11]>>4))&65535);
      dst+=12;
    }
    for(const i of model.indices)indices[di++]=base+i;
  }
  return {vertices,indices};
}

function transformed(m,v,point) {
  return [m[0]*v[0]+m[4]*v[1]+m[8]*v[2]+(point?m[12]:0),
          m[1]*v[0]+m[5]*v[1]+m[9]*v[2]+(point?m[13]:0),
          m[2]*v[0]+m[6]*v[1]+m[10]*v[2]+(point?m[14]:0)];
}

// Template axes come from the same sampled curves that emit the twig tubes.
// Large coordinate arrays materialize once, only for the hero and only when a
// caller actually reads them. Growth order distinguishes structural joints
// from the fine wood within a single annual shoot.
function inspection(raw,sources,sprays,models,groundHeight) {
  const tips=raw.tips.map(sourceTip=>{
    if(!sourceTip.leafy) return sourceTip;
    const {sprayIndex,...tip}=sourceTip;
    const instance=sprays[sprayIndex], axis=models[instance.variant].shootAxes[0];
    return {...tip,pos:transformed(instance.matrix,axis.tip,true),
      dir:normalized(transformed(instance.matrix,axis.tipDir,false))};
  });
  const result={treeHeight:raw.treeHeight,trunk:raw.trunk,junctions:raw.junctions,tips,groundHeight};
  Object.defineProperty(result,'branches',{get:()=>raw.branches});
  Object.defineProperty(result,'rootJunctions',{value:raw.rootJunctions});
  for(const name of ['shootJunctions','shootTips']) {
    Object.defineProperty(result,name,{enumerable:false,configurable:true,get() {
      const joints=name==='shootJunctions';
      const entries=[];
      for(let i=0;i<sprays.length;i++) {
        const inst=sprays[i],source=sources[i],m=inst.matrix;
        const sx=Math.hypot(m[0],m[1],m[2]);
        const sy=Math.hypot(m[4],m[5],m[6]);
        const sz=Math.hypot(m[8],m[9],m[10]);
        for(const axis of models[inst.variant].shootAxes) {
          if(!joints && axis.depth===0 && source.continues) continue;
          const localDir=joints?axis.dir:axis.tipDir;
          const item={pos:transformed(m,joints?axis.pos:axis.tip,true),
            dir:normalized(transformed(m,localDir,false)),
            kind:axis.depth===0?'spray':'twig',order:(source.order??3)+axis.depth};
          if(joints) {
            // The transformed disk may be elliptical. Preserve cross-sectional
            // area when reporting its equivalent circular radius.
            const areaScale=sx*sy*sz*Math.hypot(localDir[0]/sx,localDir[1]/sy,localDir[2]/sz);
            item.radius=axis.radius*Math.sqrt(areaScale);
          }
          entries.push(item);
        }
      }
      Object.defineProperty(result,name,{value:entries,enumerable:false});
      return entries;
    }});
  }
  return result;
}

export function makeFoliage(spruce) {
  const {detailMeshes,compactMeshes,axisMeshes,cardMeshes,coarseMeshes,bounds}=makeLibrary();
  const sources=spruce.sprays,raw=spruce.inspect;
  const sprays=[];
  for(const [i,s] of sources.entries()) {
    let pos=s.pos;
    if(i>0 && sources[i-1].continues) {
      // Retained annual growth breaks through its parent's terminal bud.
      // Use the deformed local bud axis after variant selection and transform
      // its broadest ring to the world, including the parent's roll and scale.
      const parent=sprays[i-1],axis=detailMeshes[parent.variant].shootAxes[0];
      const end=sprayScaffolds[parent.variant].length;
      const center=[.45*axis.tip[0],.45*axis.tip[1],end+.45*(axis.tip[2]-end)];
      pos=transformed(parent.matrix,center,true);
    }
    sprays.push(instance(s,i,bounds,pos));
  }
  return {detailMeshes,compactMeshes,axisMeshes,cardMeshes,coarseMeshes,sprays,mid:bakeInstances(cardMeshes,sprays),
    coarse:bakeInstances(coarseMeshes,sprays),inspect:groundHeight=>inspection(raw,sources,sprays,detailMeshes,groundHeight)};
}
