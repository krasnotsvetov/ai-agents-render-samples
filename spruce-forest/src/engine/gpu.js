export async function connectGPU(canvas, checkDevice) {
  if(!navigator.gpu) throw new Error('WebGPU requires a compatible browser and HTTPS or localhost.');
  let adapter;
  // Some cold headless adapters only become available after the GPU process starts.
  for(let i=0;i<8&&!adapter;i++) {
    adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});
    if(!adapter) await new Promise(resolve=>setTimeout(resolve,200));
  }
  if(!adapter) throw new Error('No WebGPU adapter available');
  const timestamp=adapter.features.has('timestamp-query');
  const requiredFeatures=['timestamp-query','texture-compression-bc'].filter(f=>adapter.features.has(f));
  const device=await adapter.requestDevice({requiredFeatures});
  try {checkDevice?.(device);}
  catch (error) {device.destroy(); throw error;}
  const context=canvas.getContext('webgpu'), format=navigator.gpu.getPreferredCanvasFormat();
  context.configure({device,format,alphaMode:'opaque',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
  return {adapter,device,context,format,timestamp};
}
export function gpuBuffer(device,label,data,usage) {
  const size=Math.max(4,(data.byteLength+3)&~3);
  const buffer=device.createBuffer({label,size,usage,mappedAtCreation:true});
  new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));
  buffer.unmap(); return buffer;
}
function packShoot(vertices,sky) {
  // Vertex colour is sqrt-encoded so dark needle pigments retain precision.
  // UVs address a normalized atlas; packed integers keep the coverage seed exact.
  const count=vertices.length/12, bytes=new ArrayBuffer(count*28);
  const position=new Float32Array(bytes),packed=new Uint32Array(bytes);
  const sign=new Int8Array(bytes),color=new Uint8Array(bytes),uv=new Uint16Array(bytes);
  for(let i=0;i<count;i++) {
    const p=i*12,q=i*28;
    position[i*7]=vertices[p];position[i*7+1]=vertices[p+1];position[i*7+2]=vertices[p+2];
    for(let k=0;k<3;k++) {
      sign[q+12+k]=Math.round(127*Math.max(-1,Math.min(1,vertices[p+3+k])));
      color[q+20+k]=Math.round(255*Math.sqrt(Math.min(1,Math.max(0,vertices[p+8+k]/1.6))));
    }
    const visibility=sky?sky(vertices[p],vertices[p+1],vertices[p+2]):1;
    sign[q+15]=Math.round(127*(visibility*2-1));
    uv[i*14+8]=Math.round(65535*Math.max(0,Math.min(1,vertices[p+6])));
    uv[i*14+9]=Math.round(65535*Math.max(0,Math.min(1,vertices[p+7])));
    packed[i*7+6]=Math.round(vertices[p+11]);
  }
  return new Uint8Array(bytes);
}
export class GPUMesh {
  constructor(device,label,mesh,sky=null,shoot=false,contact=null) {
    this.label=label; this.bounds=mesh.bounds;
    const source=mesh.vertices;
    const data=shoot?packShoot(source,sky):source;
    this.vertex=gpuBuffer(device,label+' vertices',data,GPUBufferUsage.VERTEX);
    const vertices=source.length/12;
    let index=mesh.indices;
    // Near physical shoots have consecutive, disjoint vertex ranges. Their
    // individual draws can address 64K vertices relative to each range start.
    const local=shoot && vertices>65536 && mesh.ranges?.length && mesh.ranges.every(r=>r.vertexCount<=65536);
    if(local) {
      index=new Uint16Array(mesh.indices.length);
      for(const {firstIndex,count,firstVertex} of mesh.ranges) {
        for(let i=firstIndex;i<firstIndex+count;i++)index[i]=mesh.indices[i]-firstVertex;
      }
    } else if(vertices<=65536 && !(index instanceof Uint16Array))index=new Uint16Array(index);
    this.index=gpuBuffer(device,label+' indices',index,GPUBufferUsage.INDEX);
    if(!shoot) {
      const values=new Uint8Array(source.length/12*8);
      const words=new Uint32Array(values.buffer);
      const quantize=(v,m)=>Math.round(Math.max(0,Math.min(1,v))*m);
      for(let i=0;i<source.length;i+=12) {
        const j=(i/12)*8;
        values[j]=sky?Math.round(255*sky(source[i],source[i+1],source[i+2])):255;
        if(mesh.barkOffsets)values[j+1]=mesh.barkOffsets[i/12];
        // The visibility stream has two spare normalized bytes. Use them
        // for independent wheel pressure and moisture on exposed soil.
        if(mesh.travelSoilAt && source[i+11]>3.0001) {
          const lane=mesh.travelSoilAt(source[i],source[i+2]);
          values[j+2]=quantize(lane.compaction??0,255);
          values[j+3]=quantize(lane.damp??0,255);
        }
        let bits=0;
        const chart=contact?.(source[i],source[i+1],source[i+2],source[i+11],i/12);
        if(chart) bits=quantize(chart.u,1023) | quantize(chart.v,1023)<<10 | quantize(chart.weight,15)<<20;
        // Wetland terrain reuses the height-offset byte (wood only) and the
        // eight high bits beyond the 24-bit root-contact UV and coverage.
        const mire=mesh.mireAt?.(source[i],source[i+2],source[i+1]);
        if(mire?.weight>0) {
          values[j+1]=quantize(mire.weight,255);
          if(values[j+1]) bits|=(mire.code??quantize(mire.moss,255))<<24;
        }
        // Outside a mire the upper byte describes the exposed erosion
        // parcel at this actual vertex, including under a different layer.
        if(mesh.bankMaterial && !values[j+1]) {
          bits|=mesh.bankMaterial[i/12]<<24;
        }
        words[j/4+1]=bits;
      }
      this.sky=gpuBuffer(device,label+' diffuse visibility',values,GPUBufferUsage.VERTEX);
    }
    this.format=index instanceof Uint16Array?'uint16':'uint32';
    this.count=index.length;
    this.bytes=this.vertex.size+this.index.size+(this.sky?.size||0);
    if(mesh.ranges) this.parts=mesh.ranges.map(r=>({...r,baseVertex:local?r.firstVertex:0,
      vertex:this.vertex,index:this.index,sky:this.sky,format:this.format}));
    if(local)this.drawParts=this.parts;
  }
  destroy() {this.vertex.destroy();this.index.destroy();this.sky?.destroy();}
}
export const vertexLayouts=[
  {arrayStride:48,attributes:[
    {shaderLocation:0,offset:0,format:'float32x3'},
    {shaderLocation:1,offset:12,format:'float32x3'},
    {shaderLocation:2,offset:24,format:'float32x2'},
    {shaderLocation:3,offset:32,format:'float32x3'},
    {shaderLocation:4,offset:44,format:'float32'}]},
  {arrayStride:80,stepMode:'instance',attributes:[0,1,2,3,4].map(i=>({shaderLocation:i===4?10:5+i,offset:i*16,format:'float32x4'}))},
  {arrayStride:8,attributes:[{shaderLocation:9,offset:0,format:'unorm8x4'},
    {shaderLocation:11,offset:4,format:'uint32'}]}
];

export const shootLayouts=[
  {arrayStride:28,attributes:[
    {shaderLocation:0,offset:0,format:'float32x3'},
    {shaderLocation:1,offset:12,format:'snorm8x4'},
    {shaderLocation:2,offset:16,format:'unorm16x2'},
    {shaderLocation:3,offset:20,format:'unorm8x4'},
    {shaderLocation:4,offset:24,format:'uint32'}]},
  vertexLayouts[1]
];

export class Pipelines {
  constructor(device) {this.device=device; this.cache=new Map();}
  create(label,descriptor) {
    if(!this.cache.has(label)) this.cache.set(label,this.device.createRenderPipelineAsync({label,...descriptor}));
    return this.cache.get(label);
  }
}

// A frame's draw list uses a single instance stream. Stable cameras reuse both
// the list and the upload. A moving camera replaces just the occupied range.
export class DrawList {
  constructor(device,label) {
    this.device=device; this.label=label; this.groups=new Map();
    this.count=0; this.store=new Float32Array(20*64);
    this.buffer=null; this.batches=[];
  }
  add(mesh,kind,matrix,tint=[1,1,1],sky=1,fade=1,polarity=0,seed=0) {
    if(mesh?.count) this.addRecord(mesh,kind,[matrix,tint,sky,fade,polarity,seed]);
  }
  // Repeated scene instances can reuse their placement record in every pass.
  // The list copies it into the GPU upload buffer before the next collection.
  addRecord(mesh,kind,record) {
    let byKind=this.groups.get(kind);
    if(!byKind) {byKind=new Map();this.groups.set(kind,byKind);}
    let group=byKind.get(mesh);
    if(!group) {group={mesh,kind,records:[]}; byKind.set(mesh,group);}
    group.records.push(record); this.count++;
  }
  clear() { this.groups.clear(); this.count=0; this.batches.length=0; }
  upload() {
    const size=this.count*20;
    if(this.store.length<size) this.store=new Float32Array(2**Math.ceil(Math.log2(size)));
    if(!this.buffer||this.buffer.size<this.store.byteLength) {
      this.buffer?.destroy();
      this.buffer=this.device.createBuffer({label:this.label+' instances',size:this.store.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
    }
    let i=0;
    for(const byKind of this.groups.values()) for(const {mesh,kind,records} of byKind.values()) {
      if(mesh.drawParts) {
        for(const part of mesh.drawParts)this.batches.push({mesh:part,kind,first:i/20,count:records.length});
      } else this.batches.push({mesh,kind,first:i/20,count:records.length});
      for(const [m,c,sky,fade,polarity,seed] of records) {
        this.store.set(m,i);
        this.store[i+3]=c[0]; this.store[i+7]=c[1]; this.store[i+11]=c[2]; this.store[i+15]=1;
        this.store[i+16]=sky;this.store[i+17]=fade;this.store[i+18]=polarity;this.store[i+19]=seed;
        i+=20;
      }
    }
    if(size) this.device.queue.writeBuffer(this.buffer,0,this.store,0,size);
    this.groups.clear();
  }
  draw(pass,pipelines,stats,renderer=null) {
    let last,usingGameLibrary=false;
    pass.setVertexBuffer(1,this.buffer);
    for(const {mesh,kind,first,count} of this.batches) {
      const pipe=typeof kind==='object'?kind.pipeline:pipelines[kind];
      if(!pipe) continue;
      if(pipe!==last) {
        pass.setPipeline(pipe);last=pipe;
        const game=kind.gameSurfaceLibrary===true;
        if(renderer && game!==usingGameLibrary) {
          pass.setBindGroup(1,game?renderer.gameMaterialGroup:renderer.materialGroup);
          usingGameLibrary=game;
        }
      }
      if(kind.group) pass.setBindGroup(3,kind.group);
      pass.setVertexBuffer(0,mesh.vertex);if(mesh.sky) pass.setVertexBuffer(2,mesh.sky); pass.setIndexBuffer(mesh.index,mesh.format);
      pass.drawIndexed(mesh.count,count,mesh.firstIndex??0,mesh.baseVertex??0,first);
      if(stats) {stats.drawCalls++; stats.instances+=count; stats.triangles+=mesh.count/3*count;}
    }
    if(usingGameLibrary)pass.setBindGroup(1,renderer.materialGroup);
  }
}

export const screenTriangle = depth => `
@vertex fn screenVertex(@builtin(vertex_index) idx:u32)->@builtin(position) vec4f {
  let p = vec2f(f32((idx << 1u) & 2u),f32(idx & 2u));
  return vec4f(p*2.0-1.0,${depth}.0,1.0);
}`;

export const fullScreenVertex=screenTriangle(1);

export class TextureLoader {
  constructor(device) {
    this.device=device; this.pipelines=new Map();
    this.sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
    this.module=device.createShaderModule({label:'Linear-light mip filter',code:fullScreenVertex+`
@group(0) @binding(0) var tex:texture_2d<f32>;
@group(0) @binding(1) var sam:sampler;
@fragment fn fs(@builtin(position) p:vec4f)->@location(0) vec4f {
  return textureSampleLevel(tex,sam,p.xy/vec2f(max(textureDimensions(tex)/2u,vec2u(1u))),0.0);
}`});
  }
  async load(urls,srgb) {
    const maps=await Promise.all(urls.map(async path=>{
      const response=await fetch(path);
      if(!response.ok) throw new Error('Missing texture '+path+' ('+response.status+')');
      return createImageBitmap(await response.blob(),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
    }));
    const {width,height}=maps[0],format=srgb?'rgba8unorm-srgb':'rgba8unorm';
    if(maps.some(m=>m.width!==width||m.height!==height)) throw new Error('Texture array dimensions differ: '+urls);
    const texture=this.device.createTexture({label:urls.join(', '),size:[width,height,maps.length],format,
      mipLevelCount:1+Math.floor(Math.log2(Math.max(width,height))),
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    maps.forEach((source,z)=>{
      this.device.queue.copyExternalImageToTexture({source},{texture,origin:[0,0,z]},[width,height]);
      source.close();
    });
    this.generateMips(texture);
    return texture;
  }
  generateMips(texture) {
    const device=this.device, format=texture.format;
    if(!this.pipelines.has(format)) this.pipelines.set(format,device.createRenderPipeline({
      label:'Mip '+format,layout:'auto',vertex:{module:this.module,entryPoint:'screenVertex'},
      fragment:{module:this.module,entryPoint:'fs',targets:[{format}]}}));
    const pipeline=this.pipelines.get(format),encoder=device.createCommandEncoder();
    for(let layer=0;layer<texture.depthOrArrayLayers;layer++) {
      const view=level=>texture.createView({dimension:'2d',baseArrayLayer:layer,arrayLayerCount:1,baseMipLevel:level,mipLevelCount:1});
      let prev=view(0);
      for(let level=1;level<texture.mipLevelCount;level++) {
        const dest=view(level), pass=encoder.beginRenderPass({colorAttachments:[{view:dest,loadOp:'clear',clearValue:[0,0,0,0],storeOp:'store'}]});
        pass.setPipeline(pipeline); pass.setBindGroup(0,device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
          entries:[{binding:0,resource:prev},{binding:1,resource:this.sampler}]}));
        pass.draw(3); pass.end(); prev=dest;
      }
    }
    device.queue.submit([encoder.finish()]);
  }
}


// Diagnostic API calls can read the command counts after the measured frame.
// Animation consumes the same buffers as indirect draws without mapping them.
export async function readIndirectCounts(device,commands,staging) {
  const encoder=device.createCommandEncoder();
  encoder.copyBufferToBuffer(commands,0,staging,0,commands.size);
  device.queue.submit([encoder.finish()]);
  await staging.mapAsync(GPUMapMode.READ);
  const words=new Uint32Array(staging.getMappedRange()).slice();
  staging.unmap();
  return words;
}
