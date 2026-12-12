// The same interval in metres drives the local shoot jobs and the GPU's
// whole-tree draw commands. Distances are measured to the crown envelope.
export function standDistances(screenScale=1, cascade=-1) {
  if(cascade>=0) {
    const far=cascade===0?18:12;
    return {local:4.5, start:far, end:far};
  }
  return {local:5.4*screenScale,start:21.5*screenScale,end:26*screenScale};
}

export function crownBounds(proto,m) {
  const size=Math.hypot(m[4],m[5],m[6]), half=proto.height*.5;
  const radius=proto.radius*Math.max(Math.hypot(m[0],m[1],m[2]),Math.hypot(m[8],m[9],m[10]));
  return {
    x:m[12]+m[4]*half,y:m[13]+m[5]*half,z:m[14]+m[6]*half,
    radius:radius+Math.hypot(m[4],m[6])*half,
    halfHeight:Math.abs(m[5])*half+proto.radius*Math.hypot(m[1],m[9]),size
  };
}

// The spare word at the end of the original 112-byte record marks a
// backdrop. Leave the original visibility program intact in other scenes.
const shader=hasBackdrop=>/* wgsl */ `
struct Instance { a:vec4f, b:vec4f, c:vec4f, d:vec4f, properties:vec4f }
struct Tree { instance:Instance, centerRadius:vec4f, heightSize:vec2f, prototype:u32, padding:u32 }
struct Draw { indexCount:u32, count:atomic<u32>, firstIndex:u32, baseVertex:i32, firstInstance:u32 }
struct View { planes:array<vec4f,6>, eye:vec4f, distances:vec4f }
@group(0) @binding(0) var<storage,read> stand:array<Tree>;
@group(0) @binding(1) var<storage,read_write> instances:array<Instance>;
@group(0) @binding(2) var<storage,read_write> draws:array<Draw>;
@group(0) @binding(3) var<uniform> view:View;

@compute @workgroup_size(64) fn classify(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&stand)){return;}
  let tree=stand[id.x];
  let center=tree.centerRadius.xyz; let r=tree.centerRadius.w; let h=tree.heightSize.x;
  let ext=vec3f(r,h+.2,r);
  for(var i=0u;i<6u;i++) {
    let plane=view.planes[i];
    if(dot(plane,vec4f(center,1))+dot(abs(plane.xyz),ext)<0.0){return;}
  }
  let delta=view.eye.xyz-center;
  let distanceM=length(max(vec2f(length(delta.xz)-r,abs(delta.y)-h),vec2f(0)));
${hasBackdrop ? `  if(tree.padding!=0u) {
    if(view.distances.w>0.0 && distanceM>view.distances.w){return;}
    let proxy=atomicAdd(&draws[3u*tree.prototype+2u].count,1u);
    instances[(2u*tree.prototype+1u)*arrayLength(&stand)+proxy]=tree.instance;
    return;
  }
` : ''}  let nearScale=select(1.0,min(1.0,tree.heightSize.y),view.distances.z>view.distances.y);
  if(distanceM<view.distances.x*nearScale){return;} // Bounded CPU jobs own the near field.
  let start=view.distances.y*tree.heightSize.y;
  let end=view.distances.z*tree.heightSize.y;
  let transition=start<end && distanceM>start && distanceM<end;
  let fade=clamp((end-distanceM)/max(.0001,end-start),0.0,1.0);
  let slot=3u*tree.prototype;
  let first=2u*tree.prototype*arrayLength(&stand);
  var inst=tree.instance;
  if(distanceM>=end || transition) {
    if(transition){inst.properties.y=fade;inst.properties.z=-1.0;}
    let proxy=atomicAdd(&draws[slot+2u].count,1u);
    instances[first+arrayLength(&stand)+proxy]=inst;
  }
  if(distanceM<end) {
    if(transition){inst.properties.y=fade;inst.properties.z=1.0;}
    // Both meshes consume one compacted transform range.
    let index=atomicAdd(&draws[slot].count,1u);
    atomicAdd(&draws[slot+1u].count,1u);
    instances[first+index]=inst;
  }
}`;

import {gpuBuffer,readIndirectCounts} from './gpu.js';

const cellSize=16;
const cellKey=(x,z)=>x+','+z;

// Only the moving camera's immediate neighbourhood needs host-side geometry
// cluster lists and variable-capacity shoot jobs. The rest of the stand never
// returns to the host on the path from culling through drawing.
export class StandCulling {
  static async create(device,world) {
    const self=new StandCulling(device,world);
    self.pipeline=await device.createComputePipelineAsync({label:'Forest visibility and LOD bins',layout:'auto',
      compute:{module:device.createShaderModule({label:'Stand visibility',code:shader(!!world.farTrees?.length)}),entryPoint:'classify'}});
    self.views=Array.from({length:3},(_,i)=>new StandView(self,[0,13,63][i]));
    return self;
  }
  constructor(device,world) {
    this.device=device;this.world=world;this.population=world.standTrees??world.trees;
    this.count=this.population.length;
    this.meshes=(world.standVariants??world.variants).flatMap(v=>[v.woodMid,v.coarse,v.billboard]);
    this.trees=device.createBuffer({label:'Stand transforms and crown bounds',size:this.count*112,
      usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    const commands=new Uint32Array(this.meshes.length*5);
    this.meshes.forEach((mesh,i)=>{commands[i*5]=mesh.count;commands[i*5+2]=mesh.firstIndex??0;});
    this.template=gpuBuffer(device,'Immutable stand commands',commands,GPUBufferUsage.COPY_SRC);
    this.revision=-1;
  }
  sync() {
    const {world}=this;
    if(this.revision===world.standRevisions.instances)return;
    const records=new Float32Array(this.count*28),words=new Uint32Array(records.buffer);
    this.cells=new Map();this.maxRadius=0;
    for(const [index,tree] of this.population.entries()) {
      const m=tree.node.world, b=crownBounds(world.variants[tree.prototypeIndex],m);
      const k=index*28, seed=10039*(tree.prototypeIndex+1)+Math.round((tree.yaw+.1)*908);
      records.set(m,k);records[k+3]=tree.tint[0];records[k+7]=tree.tint[1];records[k+11]=tree.tint[2];
      records.set([1,1,0,seed,b.x,b.y,b.z,b.radius,b.halfHeight,b.size],k+16);
      words[k+26]=tree.standVariant??tree.prototypeIndex;
      if(tree.farOnly) {words[k+27]=1;continue;}
      const key=cellKey(Math.floor(b.x/cellSize),Math.floor(b.z/cellSize));
      if(!this.cells.has(key))this.cells.set(key,[]);
      this.cells.get(key).push(tree);this.maxRadius=Math.max(this.maxRadius,b.radius);
    }
    this.device.queue.writeBuffer(this.trees,0,records);
    this.revision=world.standRevisions.instances;
  }
  *nearby(eye,distance) {
    const reach=distance+this.maxRadius+.01;
    const i=Math.floor((eye[0]-reach)/cellSize),j=Math.floor((eye[2]-reach)/cellSize);
    const iMax=Math.floor((eye[0]+reach)/cellSize),jMax=Math.floor((eye[2]+reach)/cellSize);
    for(let z=j;z<=jMax;z++)for(let x=i;x<=iMax;x++){
      const cell=this.cells.get(cellKey(x,z));
      if(cell)yield* cell;
    }
  }
  get bytes() {
    return this.trees.size+this.template.size+this.views.reduce((n,v)=>n+v.params.size+v.instances.size+v.args.size+(v.read?.size||0),0);
  }
}

class StandView {
  constructor(stand,shadowRange) {
    this.shadowRange=stand.world.farTrees?.length ? shadowRange : 0;
    this.stand=stand;
    const d=stand.device;
    this.params=d.createBuffer({label:'Stand view',size:128,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.args=d.createBuffer({label:'Stand draw counts',size:stand.template.size,usage:GPUBufferUsage.COPY_SRC|
      GPUBufferUsage.COPY_DST|GPUBufferUsage.INDIRECT|GPUBufferUsage.STORAGE});
    this.instances=d.createBuffer({label:'Visible tree transforms',size:2*(stand.meshes.length/3)*stand.count*80,
      usage:GPUBufferUsage.VERTEX|GPUBufferUsage.STORAGE});
    this.group=d.createBindGroup({label:'Forest visibility inputs',layout:stand.pipeline.getBindGroupLayout(0),entries:
      [stand.trees,this.instances,this.args,this.params].map((buffer,binding)=>({binding,resource:{buffer}}))});
    this.counts={instances:0,triangles:0,meshTriangles:0,wood:0,foliage:0,proxy:0};
  }
  prepare(planes,eye,{local,start,end}) {
    const data=new Float32Array(32);
    planes.forEach((p,i)=>data.set(p,4*i));
    data.set(eye,24); data.set([local,start,end,this.shadowRange],28);
    this.stand.device.queue.writeBuffer(this.params,0,data);
    this.dirty=true;
  }
  encode(encoder) {
    if(!this.dirty)return;
    encoder.copyBufferToBuffer(this.stand.template,0,this.args,0,this.args.size);
    const pass=encoder.beginComputePass({label:'Cull stand and compact LODs'});
    pass.setPipeline(this.stand.pipeline);pass.setBindGroup(0,this.group);
    pass.dispatchWorkgroups(Math.ceil(this.stand.count/64));pass.end();
    this.dirty=false;this.statsDirty=true;
  }
  draw(pass,pipelines,stats,tierCount=3) {
    const {stand}=this;
    const types=['solidFade','cards','proxy'];
    // Render mesh trees before proxies so covered far foliage can fail depth.
    for(let type=0;type<tierCount;type++)for(let i=type;i<stand.meshes.length;i+=3) {
      const mesh=stand.meshes[i],offset=(2*Math.floor(i/3)+(type===2?1:0))*stand.count*80;
      if(i===type)pass.setPipeline(pipelines[types[type]]??pipelines.solid);
      pass.setVertexBuffer(0,mesh.vertex);pass.setVertexBuffer(1,this.instances,offset);
      if(mesh.sky)pass.setVertexBuffer(2,mesh.sky);
      pass.setIndexBuffer(mesh.index,mesh.format);
      pass.drawIndexedIndirect(this.args,i*20);
    }
    stats.drawCalls+=tierCount*stand.meshes.length/3;
  }
  // The host requests precise counts for a completed diagnostic frame.
  // Normal animation has no visibility readback or dependency on the result.
  async readCounts() {
    if(!this.statsDirty)return;
    this.statsDirty=false;
    const d=this.stand.device;
    this.read??=d.createBuffer({label:'Forest visibility counters',size:this.args.size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    const commands=await readIndirectCounts(d,this.args,this.read);
    const counts={instances:0,triangles:0,meshTriangles:0,wood:0,foliage:0,proxy:0};
    for(let i=0;i<this.stand.meshes.length;i++) {
      const n=commands[5*i+1];
      const faces=n*commands[5*i]/3;
      counts.instances+=n;counts.triangles+=faces;
      if(i%3!==2)counts.meshTriangles+=faces;
      counts[['wood','foliage','proxy'][i%3]]+=n;
    }
    this.counts=counts;
  }
}
