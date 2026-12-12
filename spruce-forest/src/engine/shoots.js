import { gpuBuffer, readIndirectCounts } from './gpu.js';
import { inverse, transformPoint, frustumPlanes } from './math.js';
import { shootRegionCount as partsPerSpray } from '../foliage.js';

const variantsPerTier=4,tiersPerPart=3;
const wholeRow=partsPerSpray*tiersPerPart,rows=wholeRow+3,draws=rows*variantsPerTier;
// Distances are scaled by the specimen and by pixel density. The tested
// 0.88 mm broad blade spans about one native pixel at 0.82 m. At two
// metres individual blades still separate along the 10–20 mm needle axis.
const fullStart=.48, fullEnd=.62, compactEnd=2.35, axialStart=2.45, axialEnd=2.95;
const shader = /* wgsl */ `
struct Spray { a:vec4f, b:vec4f, c:vec4f, d:vec4f, bound:vec4f, props:vec4f }
struct Tree { a:vec4f, b:vec4f, c:vec4f, d:vec4f, range:vec4u, tint:vec4f }
struct Instance { a:vec4f, b:vec4f, c:vec4f, d:vec4f, props:vec4f }
struct Draw { indexCount:u32, count:atomic<u32>, firstIndex:u32, baseVertex:i32, firstInstance:u32 }
struct Bound {center:vec4f,extent:vec4f,drawExtent:vec4f}
struct View {
  planes:array<vec4f,6>, eye:vec4f, padded:array<vec4f,6>,
  offsets:array<vec4u,${rows}>, sharedParts:u32
}
@group(0) @binding(0) var<storage,read> sprays:array<Spray>;
@group(0) @binding(1) var<storage,read> trees:array<Tree>;
@group(0) @binding(2) var<storage,read_write> instances:array<Instance>;
@group(0) @binding(3) var<storage,read_write> args:array<Draw>;
@group(0) @binding(4) var<uniform> view:View;
@group(0) @binding(5) var<uniform> parts:array<Bound,${partsPerSpray*variantsPerTier}>;

fn inView(centerLocal:vec3f,extent:vec3f,axes:mat3x3f,origin:vec3f)->bool {
  let center=axes*centerLocal+origin;
  let extents=mat3x3f(axes[0]*extent.x,axes[1]*extent.y,axes[2]*extent.z);
  let ymax=center.y+abs(extents[0].y)+abs(extents[1].y)+abs(extents[2].y);
  // Both differences of sinusoids in windOffset are bounded by two. Project
  // its maximum displacement along the actual direction onto the view plane.
  let wind=(.06+.011)*2.0*smoothstep(.3,17.0,ymax);
  for(var i=0u;i<6u;i++) {
    let p=view.padded[i];
    let reach=dot(abs(transpose(extents)*p.xyz),vec3f(1.0));
    if(dot(p,vec4f(center,1))+reach+wind*abs(.69*p.x+.39*p.z) < -0.0001){return false;}
  }
  return true;
}
fn emit(level:u32,variant:u32,tree:Tree,s:Spray,m:mat3x3f,phase:f32,sign:f32,seed:f32) {
  let slot=level*4u+variant;
  let idx=view.offsets[level][variant]+atomicAdd(&args[slot].count,1u);
  let tint=tree.tint.rgb*s.props.x;
  instances[idx]=Instance(vec4f(m*s.a.xyz,tint.r),vec4f(m*s.b.xyz,tint.g),
    vec4f(m*s.c.xyz,tint.b),vec4f(m*s.d.xyz+tree.d.xyz,1.0),vec4f(s.props.y,phase,sign,seed));
}
// If the adapter cannot hold a distinct transform stream for every region,
// each tier shares its transforms while retaining all local uint16 ranges.
fn emitShared(level:u32,v:u32,tree:Tree,s:Spray,m:mat3x3f,f:f32,sign:f32,seed:f32) {
  emit(level,v,tree,s,m,f,sign,seed);
  for(var part=1u;part<${partsPerSpray}u;part++){
    atomicAdd(&args[(part*${tiersPerPart}u+level)*4u+v].count,1u);
  }
}
@compute @workgroup_size(64) fn cull(@builtin(global_invocation_id) id:vec3u) {
  let tree=trees[id.y]; if(id.x>=tree.range.y) {return;}
  let s=sprays[tree.range.x+id.x]; let m=mat3x3f(tree.a.xyz,tree.b.xyz,tree.c.xyz);
  let center=m*s.bound.xyz+tree.d.xyz;
  let radius=s.bound.w*tree.d.w+.08;
  for(var i=0u;i<6u;i++) {if(dot(view.planes[i],vec4f(center,1)) < -radius){return;}}
  let scale=select(1.0,min(1.0,tree.tint.w),tree.range.z!=0u);
  let distanceM=max(0.0,distance(view.eye.xyz,center)-radius)/(view.eye.w*scale);
  let v=u32(s.d.w);
  let seed=f32((tree.range.x+id.x+1039u*id.y)&65535u);
  // Measure distance to the actual oriented blade bounds. A bounding sphere
  // alone promotes an entire metre-long spray when only a corner is nearby.
  let cofactor=mat3x3f(cross(m[1],m[2]),cross(m[2],m[0]),cross(m[0],m[1]));
  let localEye=transpose(cofactor)*(view.eye.xyz-center)/dot(m[0],cofactor[0]);
  let axes=mat3x3f(normalize(s.a.xyz),normalize(s.b.xyz),normalize(s.c.xyz));
  let outside=max(abs(transpose(axes)*localEye)-vec3f(s.a.w,s.b.w,s.c.w)-vec3f(.025),vec3f(0));
  let needleScale=sqrt(length(s.a.xyz)*length(s.c.xyz));
  let bladeDistance=length(outside)/(view.eye.w*needleScale);
  // The baked diffuse sky visibility estimates how much surrounding tissue
  // occupies each shoot's hemisphere. Extend the solid needles on exposed
  // sprays where players can see between the ranks, while retaining solid
  // blades at close range on every shoot.
  let exposure=smoothstep(.22,.55,s.props.y);
  let compact0=mix(.85,${compactEnd}-.27,exposure);
  let compact1=mix(1.08,${compactEnd},exposure);
  if(view.sharedParts!=0u && bladeDistance<compact1) {
    if(bladeDistance<${fullStart}){emitShared(0u,v,tree,s,m,1,0,seed);}
    else if(bladeDistance<${fullEnd}){
      let f=1.0-smoothstep(${fullStart},${fullEnd},bladeDistance);
      emitShared(0u,v,tree,s,m,f,1,seed);emitShared(1u,v,tree,s,m,f,-1,seed);
    }else if(bladeDistance<compact0){emitShared(1u,v,tree,s,m,1,0,seed);}
    else{
      let f=1.0-smoothstep(compact0,compact1,bladeDistance);
      emitShared(1u,v,tree,s,m,f,1,seed);emitShared(2u,v,tree,s,m,f,-1,seed);
    }
    return;
  }
  if(bladeDistance<compact1) {
    let basis=mat3x3f(s.a.xyz,s.b.xyz,s.c.xyz);
    let toWorld=m*basis;
    let origin=m*s.d.xyz+tree.d.xyz;
    let localPoint=transpose(axes)*(transpose(cofactor)*(view.eye.xyz-origin)/dot(m[0],cofactor[0]));
    let scales=vec3f(length(s.a.xyz),length(s.b.xyz),length(s.c.xyz));
    for(var part=0u;part<${partsPerSpray}u;part++) {
      let box=parts[part*4u+v];
      let delta=abs(localPoint-box.center.xyz*scales)-scales*box.extent.xyz-vec3f(.025);
      let dist=length(max(delta,vec3f(0)))/(view.eye.w*needleScale);
      let extent=select(box.extent.xyz,box.drawExtent.xyz,dist>compact0);
      if(!inView(box.center.xyz,extent,toWorld,origin)){continue;}
      let row=part*${tiersPerPart}u;
      if(dist<${fullStart}){emit(row,v,tree,s,m,1,0,seed);}
      else if(dist<${fullEnd}) {
        let f=1.0-smoothstep(${fullStart},${fullEnd},dist);
        emit(row,v,tree,s,m,f,1,seed);emit(row+1u,v,tree,s,m,f,-1,seed);
      } else if(dist<compact0){emit(row+1u,v,tree,s,m,1,0,seed);}
      else if(dist<compact1) {
        let f=1.0-smoothstep(compact0,compact1,dist);
        emit(row+1u,v,tree,s,m,f,1,seed);emit(row+2u,v,tree,s,m,f,-1,seed);
      } else {emit(row+2u,v,tree,s,m,1,0,seed);}
    }
    return;
  }
  // A large specimen can reach its whole-spray distance limit before
  // the last compact region clears the eye. Start this blend at zero on
  // the split/whole boundary, including the shared-stream fallback.
  let across=smoothstep(${axialStart},${axialEnd},bladeDistance);
  let axisDistance=mix(bladeDistance,max(bladeDistance,distanceM*(${axialEnd}/3.65)),across);
  if(axisDistance<${axialStart}) {emit(${wholeRow}u,v,tree,s,m,1,0,seed);return;}
  if(axisDistance<${axialEnd}) {
    let fraction=1.0-smoothstep(${axialStart},${axialEnd},axisDistance);
    emit(${wholeRow}u,v,tree,s,m,fraction,1,seed);emit(${wholeRow+1}u,v,tree,s,m,fraction,-1,seed);return;
  }
  let coarseDistance=min(distanceM,3.65+bladeDistance-${axialEnd});
  if(tree.range.z==0u || tree.range.w!=0u || coarseDistance<3.65) {emit(${wholeRow+1}u,v,tree,s,m,1,0,seed);return;}
  if(coarseDistance<5.4) {
    let fraction=1.0-smoothstep(3.65,5.4,coarseDistance);
    emit(${wholeRow+1}u,v,tree,s,m,fraction,1,seed);emit(${wholeRow+2}u,v,tree,s,m,fraction,-1,seed);return;
  }
  emit(${wholeRow+2}u,v,tree,s,m,1,0,seed);
}`;

// Reserve split-draw space only for cells close enough to contain physical
// shoots. The GPU still makes every per-shoot visibility and LOD decision.
function collectCloseCapacity(cells,m,eye,screenScale,out) {
  const p=transformPoint(inverse(m),eye);
  for(const cell of cells) {
    const reach=cell.radius+cell.scale*compactEnd*screenScale+.05;
    let distanceSquared=0;
    for(let k=0;k<3;k++){
      const gap=Math.max(0,cell.min[k]-p[k],p[k]-cell.max[k]);
      distanceSquared+=gap*gap;
    }
    if(distanceSquared<=reach*reach)for(let v=0;v<4;v++)out[v]+=cell.counts[v];
  }
}

// Full and compact cells use solid depth. The axial tier mixes physical
// twigs and alpha-tested needles. The two coarsest tiers are entirely projected.
function drawKind(slot) {
  if(slot<wholeRow*4)return (slot>>2)%tiersPerPart===2?1:0;
  return slot<(wholeRow+1)*4?1:2;
}

export class ShootCulling {
  static async create(device,world) {
    const self=new ShootCulling(device,world);
    self.pipeline=await device.createComputePipelineAsync({label:'Cull and compact visible shoots',layout:'auto',
      compute:{module:device.createShaderModule({label:'Shoot culling',code:shader}),entryPoint:'cull'}});
    return self;
  }
  constructor(device,world) {
    this.device=device;this.world=world;this.visible=0;
    this.counts={triangles:0,instances:0};
    const variants=world.variants;
    const templates=variants[0],parts=new Float32Array(partsPerSpray*variantsPerTier*12);
    this.meshes=[];
    for(let j=0;j<partsPerSpray;j++) {
      for(const meshes of [templates.detailMeshes,templates.compactMeshes,templates.axisMeshes]){
        this.meshes.push(...meshes.map(mesh=>mesh.parts[j]));
      }
      for(let v=0;v<variantsPerTier;v++) {
        const part=templates.detailMeshes[v].parts[j],i=12*(variantsPerTier*j+v);
        parts.set(part.center,i);parts.set(part.extent,i+4);parts.set(part.drawExtent,i+8);
      }
    }
    this.meshes.push(...templates.axisMeshes,...templates.cardMeshes,...templates.coarseMeshes);
    this.partBounds=gpuBuffer(device,'Local shoot region bounds',parts,GPUBufferUsage.UNIFORM);
    const total=variants.reduce((a,p)=>a+p.sprays.length,0);
    const data=new Float32Array(total*24);
    let at=0;
    for(const p of variants) {
      const cells=new Map();
      p.sprayOffset=at; p.variantCounts=[0,0,0,0];
      for(const s of p.sprays) {
        const i=at++*24;
        data.set(s.matrix,i);data[i+15]=s.variant;
        data[i+3]=s.halfExtent[0];data[i+7]=s.halfExtent[1];data[i+11]=s.halfExtent[2];
        data.set(s.needleCenter,i+16);data[i+19]=Math.hypot(...s.halfExtent);data[i+20]=s.tint;data[i+21]=s.sky;
        p.variantCounts[s.variant]++;
        const center=s.needleCenter,key=center.map(x=>Math.floor(x/1.5)).join(',');
        let cell=cells.get(key);
        if(!cell) {
          cell={min:[...center],max:[...center],radius:0,scale:0,counts:[0,0,0,0]};
          cells.set(key,cell);
        }
        for(let k=0;k<3;k++){
          cell.min[k]=Math.min(cell.min[k],center[k]);cell.max[k]=Math.max(cell.max[k],center[k]);
        }
        cell.radius=Math.max(cell.radius,data[i+19]);cell.counts[s.variant]++;
        const wide=Math.hypot(s.matrix[0],s.matrix[1],s.matrix[2]);
        const long=Math.hypot(s.matrix[8],s.matrix[9],s.matrix[10]);
        cell.scale=Math.max(cell.scale,Math.sqrt(wide*long));
      }
      p.closeCells=[...cells.values()];
    }
    this.sprays=gpuBuffer(device,'Immutable shoot assembly',data,GPUBufferUsage.STORAGE);
    this.args=device.createBuffer({label:'Shoot draws',size:draws*20,
      usage:GPUBufferUsage.INDIRECT|GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});
    this.params=device.createBuffer({label:'Shoot frustum / offsets',size:224+rows*16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  }
  ensure(key,bytes,usage) {
    if(!this[key]||this[key].size<bytes) {
      this[key]?.destroy();
      this[key]=this.device.createBuffer({label:key,size:Math.max(256,2**Math.ceil(Math.log2(bytes))),usage});
      this.group=null;
    }
  }
  prepare(selected,planes,eye,projectedScale,viewport) {
    this.visible=selected.length;this.changed=!!this.visible;
    if(!this.visible) {this.statsDirty=false;this.counts={triangles:0,instances:0};return;}
    const data=new Float32Array(selected.length*24),ints=new Uint32Array(data.buffer),capacity=[0,0,0,0],close=[0,0,0,0];
    let maxCount=0;
    selected.forEach((t,index)=>{
      const p=this.world.variants[t.prototypeIndex],k=index*24;
      const m=t.node.world;
      collectCloseCapacity(p.closeCells,m,eye,projectedScale,close);
      data.set(m,k);
      // Bound the maximum stretch by the largest row sum of MᵀM. This
      // is exact for rotated, nonuniformly scaled trees, and also covers shear.
      const dot=(a,b)=>m[a]*m[b]+m[a+1]*m[b+1]+m[a+2]*m[b+2];
      const xy=Math.abs(dot(0,4)),xz=Math.abs(dot(0,8)),yz=Math.abs(dot(4,8));
      data[k+15]=Math.sqrt(Math.max(dot(0,0)+xy+xz,dot(4,4)+xy+yz,dot(8,8)+xz+yz));
      ints[k+16]=p.sprayOffset;ints[k+17]=p.sprays.length;ints[k+18]=this.world.forest?1:0;
      ints[k+19]=p.keepBranchlets?1:0;
      data.set(t.tint,k+20);data[k+23]=Math.hypot(m[4],m[5],m[6]);
      for(let j=0;j<4;j++) capacity[j]+=p.variantCounts[j];
      maxCount=Math.max(maxCount,p.sprays.length);
    });
    this.workgroups=Math.ceil(maxCount/64);
    const frame=new Float32Array(56+rows*4),words=new Uint32Array(frame.buffer);
    const offsets=new Uint32Array(frame.buffer,208,draws);
    planes.forEach((p,i)=>frame.set(p,i*4));frame.set([...eye,projectedScale],24);
    let padded=planes;
    if(viewport) {
      // The temporal jitter is subpixel. Expand both lateral clip bounds by
      // one full pixel so a part cannot disappear at any sampling phase.
      const {vp,width,height}=viewport,matrix=new Float32Array(vp);
      for(let i=0;i<16;i+=4){matrix[i]*=width/(width+2);matrix[i+1]*=height/(height+2);}
      padded=frustumPlanes(matrix);
    }
    padded.forEach((p,i)=>frame.set(p,28+i*4));
    const sum=a=>a.reduce((n,x)=>n+x,0);
    const required=80*(wholeRow*sum(close)+3*sum(capacity));
    const shared=required>this.device.limits.maxStorageBufferBindingSize;
    words[52+draws]=Number(shared);
    this.offsets=[];this.activeDraws=[];let total=0;
    const commands=new Uint32Array(draws*5);
    for(let i=0;i<draws;i++){
      const near=i<wholeRow*4;
      const repeat=shared && near && i>=tiersPerPart*variantsPerTier;
      const offset=repeat?this.offsets[i%(tiersPerPart*variantsPerTier)]:total;
      this.offsets.push(offset);offsets[i]=offset;
      const reserve=(near?close:capacity)[i%4];
      if(!repeat)total+=reserve;
      if(reserve)this.activeDraws.push(i);
      commands[i*5]=this.meshes[i].count;commands[i*5+2]=this.meshes[i].firstIndex??0;
      commands[i*5+3]=this.meshes[i].baseVertex??0;
    }
    this.activeDraws.sort((a,b)=>drawKind(a)-drawKind(b));
    this.ensure('compacted',total*80,GPUBufferUsage.VERTEX|GPUBufferUsage.STORAGE);
    this.ensure('treeJobs',data.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
    const d=this.device;
    d.queue.writeBuffer(this.treeJobs,0,data);d.queue.writeBuffer(this.params,0,frame);d.queue.writeBuffer(this.args,0,commands);
    if(!this.group) this.group=d.createBindGroup({label:'Shoot culling inputs',layout:this.pipeline.getBindGroupLayout(0),
      entries:[this.sprays,this.treeJobs,this.compacted,this.args,this.params,this.partBounds].map((buffer,binding)=>({binding,resource:{buffer}}))});
  }
  encode(encoder) {
    if(!this.changed) return;
    this.changed=false;
    const pass=encoder.beginComputePass({label:'Near shoot frustum / projected LOD'});
    pass.setPipeline(this.pipeline);pass.setBindGroup(0,this.group);pass.dispatchWorkgroups(this.workgroups,this.visible);pass.end();
    this.statsDirty=true;
  }
  async readCounts() {
    if(!this.statsDirty)return;
    this.statsDirty=false;
    this.read??=this.device.createBuffer({label:'Visible shoot counts',size:this.args.size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    const commands=await readIndirectCounts(this.device,this.args,this.read);
    let triangles=0,instances=0;
    for(let i=0;i<this.meshes.length;i++){
      const n=commands[i*5+1];triangles+=commands[i*5]*n/3;instances+=n;
    }
    this.counts={triangles,instances};
  }
  draw(pass,mixedPipeline,stats,physicalPipeline=mixedPipeline,projectionPipeline=mixedPipeline) {
    if(!this.visible)return;
    const pipelines=[physicalPipeline,mixedPipeline,projectionPipeline];
    let lastPipeline,lastVertex;
    for(const i of this.activeDraws) {
      const mesh=this.meshes[i],pipeline=pipelines[drawKind(i)];
      if(pipeline!==lastPipeline){pass.setPipeline(pipeline);lastPipeline=pipeline;}
      if(mesh.vertex!==lastVertex){
        pass.setVertexBuffer(0,mesh.vertex);pass.setIndexBuffer(mesh.index,mesh.format);
        lastVertex=mesh.vertex;
      }
      pass.setVertexBuffer(1,this.compacted,this.offsets[i]*80);
      pass.drawIndexedIndirect(this.args,i*20);
    }
    stats.drawCalls+=this.activeDraws.length;
  }
}
