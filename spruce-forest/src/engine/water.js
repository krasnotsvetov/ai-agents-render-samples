// Lake water: drawn after the opaque pass, before temporal resolve.
//  1. The resolved radiance is copied (refraction and reflection source).
//  2. A single-sample pass shades the water surface against the 4x MSAA
//     scene depth (manual depth test and per-sample coverage): depth-based
//     absorption and scattering, refraction of the bed, Fresnel reflection
//     (screen-space ray march, sky probe fallback), analytic capillary-
//     gravity ripples filtered to the pixel footprint (their unresolved slope
//     variance becomes roughness), sun glints and soft shore contact.
//  3. A depth-only MSAA pass writes the surface into the scene depth so the
//     temporal resolve reprojects the water, not the bed below it.
import {globals,lighting} from './shaders.js';
import {intersectsBox} from './math.js';
import {CAMERA_NEAR} from './math.js';
import {LAKE_WGSL} from '../lake.js';

const WAVES=32;
// Directional capillary-gravity components: wind ripples (1.5-9 cm), short
// wavelets (10-70 cm) and a faint long undulation. Phase speed follows the
// deep-water dispersion relation with surface tension. Directions scatter
// widely around the wind so no set of parallel crests dominates.
function waveTable(wind=[.87,.49]) {
  const data=new Float32Array(WAVES*8),base=Math.atan2(wind[1],wind[0]);
  let r=0x9e3779b9;
  const next=()=>{r=(Math.imul(r^(r>>>15),0x2c1b3c6d)+0x297a2d39)>>>0;return r/4294967296;};
  for(let i=0;i<WAVES;i++) {
    const t=(i+.5*next())/WAVES;
    const lambda=.015*Math.pow(2.4/.015,t);
    const k=2*Math.PI/lambda;
    const group=lambda<.095?0:lambda<.7?1:2;
    const spread=group===0?1.9:group===1?1.3:.7;
    const angle=base+spread*(2*next()-1);
    const slope=group===0?.020:group===1?.010:.0025;
    const omega=Math.sqrt(9.81*k+7.3e-5*k*k*k);
    data.set([Math.cos(angle),Math.sin(angle),k,slope*(.6+.8*next()),omega,2*Math.PI*next(),group,0],i*8);
  }
  return data;
}

const A=CAMERA_NEAR/(780-CAMERA_NEAR),B=CAMERA_NEAR*780/(780-CAMERA_NEAR);

export const waterShader='diagnostic(off, derivative_uniformity);\n'+globals+/* wgsl */ `
@group(1) @binding(0) var linearClamp:sampler;
@group(1) @binding(1) var sceneColor:texture_2d<f32>;
@group(1) @binding(2) var sceneDepth:texture_depth_multisampled_2d;
@group(1) @binding(3) var<storage,read> lakes:array<f32>;
@group(1) @binding(4) var<uniform> waves:array<vec4f,${2*WAVES}>;
@group(1) @binding(6) var leafSampler:sampler;
`+lighting+LAKE_WGSL+/* wgsl */ `
override SSR_STEPS:i32=22;
override SSR_GROWTH:f32=1.27;
override RIPPLE_CELLS:f32=1.0;
const DEPTH_A=${A.toExponential(8)};
const DEPTH_B=${B.toExponential(8)};
fn viewDepth(d:f32)->f32 {return DEPTH_B/(d+DEPTH_A);}
struct WaterIn { @location(0) p:vec4f }
struct WaterV { @builtin(position) clip:vec4f, @location(0) world:vec3f, @location(1) s:f32 }
@vertex fn waterVertex(i:WaterIn)->WaterV {
  var o:WaterV;
  o.world=i.p.xyz; o.s=i.p.w;
  o.clip=frame.viewProjection*vec4f(i.p.xyz,1.0);
  return o;
}
// Depth of the surface for TAA: the same ownership test as the colour pass.
@fragment fn fsWaterDepth(i:WaterV) {
  let lake=lakeAt(i.world.xz);
  if(lake.index<0 || abs(lake.level-i.world.y)>.001) {discard;}
}
// Height-field slope of the filtered wave sum and the slope variance of the
// components the pixel cannot resolve.
fn waveSlope(xz:vec2f,t:f32,footprint:f32,gain:vec3f)->vec3f {
  var g=vec2f(0.0); var variance=0.0;
  for(var i=0u;i<${WAVES}u;i++) {
    let w=waves[2u*i]; let v=waves[2u*i+1u];
    let lambda=6.2831853/w.z;
    let keep=smoothstep(2.5*footprint,7.0*footprint,lambda);
    let amp=w.w*gain[u32(v.z)];
    let phase=w.z*dot(w.xy,xz)-v.x*t+v.y;
    g+=w.xy*(amp*keep*cos(phase));
    variance+=.5*amp*amp*(1.0-keep*keep);
  }
  return vec3f(g,variance);
}
// Value noise with its analytic gradient.
fn noiseGrad(p:vec2f)->vec3f {
  let i=floor(p); let f=fract(p);
  let u=f*f*(3.0-2.0*f); let du=6.0*f*(1.0-f);
  let a=lakeHash(i); let b=lakeHash(i+vec2f(1,0)); let c=lakeHash(i+vec2f(0,1)); let d=lakeHash(i+vec2f(1,1));
  let k=a-b-c+d;
  return vec3f(a+(b-a)*u.x+(c-a)*u.y+k*u.x*u.y,du*vec2f(b-a+k*u.y,c-a+k*u.x));
}
// Irregular ripple cells: three octaves of a height noise, each carried by
// two trains travelling at their own speeds in different directions, so the
// interference keeps changing instead of sliding rigidly.
fn rippleSlope(xz:vec2f,t:f32,footprint:f32,gain:f32)->vec3f {
  var g=vec2f(0.0); var variance=0.0;
  var scale=.42; var amp=.0042;
  let w0=vec2f(.87,.49); let w1=vec2f(.42,.91); let w2=vec2f(.98,-.20);
  for(var o=0;o<3;o++) {
    let keep=smoothstep(1.2*footprint,4.0*footprint,scale);
    let speed=.11+.32*scale;
    let a=noiseGrad((xz-w1*t*speed)/scale+vec2f(f32(o)*17.3,3.1));
    let b=noiseGrad((xz-w2*t*speed*.8)/scale*1.31+vec2f(5.7,f32(o)*9.1));
    let slope=(a.yz+b.yz*1.31*.7)*(amp/scale)*gain;
    g+=slope*keep;
    variance+=.35*(amp/scale*gain)*(amp/scale*gain)*(1.0-keep*keep);
    scale*=.41; amp*=.47;
  }
  return vec3f(g,variance);
}
fn skyRadiance(dir:vec3f)->vec3f {
  let sky=textureSampleLevel(environmentCube,leafSampler,probeDirection(dir),0.0).rgb;
  return mix(probeHorizon(dir),sky,smoothstep(.0,.043,dir.y));
}
fn screenUv(p:vec3f)->vec3f {
  let c=frame.viewProjection*vec4f(p,1.0);
  return vec3f(c.xy/c.w*vec2f(.5,-.5)+.5,c.w);
}
fn depthAt(uv:vec2f,dims:vec2f)->f32 {
  return textureLoad(sceneDepth,vec2i(clamp(uv,vec2f(0.0),vec2f(.99999))*dims),0);
}
// Screen-space reflection against the opaque depth: march, refine the first
// crossing, accept it when the ray is within a thickness of that surface,
// else continue behind the thin object. rgb: radiance, a: weight.
fn traceReflection(p:vec3f,r:vec3f,dims:vec2f,jitter:f32,alpha:f32)->vec4f {
  var stepLength=.08+.04*jitter;
  var t=stepLength; var previous=0.0;
  // The first crossing that fails the thickness test (thin foliage, a ray
  // passing behind a crown): kept as a blurred fallback so gaps between
  // needles do not flip single pixels to the bright sky probe.
  var fallback=vec4f(0.0);
  for(var i=0;i<SSR_STEPS;i++) {
    let c=frame.viewProjection*vec4f(p+r*t,1.0);
    if(c.w<=.01) {break;}
    let ndc=c.xyz/c.w; let uv=ndc.xy*vec2f(.5,-.5)+.5;
    if(any(uv<vec2f(0.0)) || any(uv>vec2f(1.0))) {break;}
    let d=depthAt(uv,dims);
    if(d>ndc.z) {
      var lo=previous; var hi=t;
      for(var k=0;k<6;k++) {
        let mid=.5*(lo+hi);
        let m=frame.viewProjection*vec4f(p+r*mid,1.0);
        let mn=m.xyz/m.w;
        if(depthAt(mn.xy*vec2f(.5,-.5)+.5,dims)>mn.z) {hi=mid;} else {lo=mid;}
      }
      let q=p+r*hi;
      let h=frame.viewProjection*vec4f(q,1.0);
      let huv=h.xy/h.w*vec2f(.5,-.5)+.5;
      let behind=h.w-viewDepth(depthAt(huv,dims));
      let edge=min(min(huv.x,1.0-huv.x),min(huv.y,1.0-huv.y));
      // Cone footprint of the rough lobe at the hit, in source pixels; at
      // least one mip so sub-pixel needles average with their gaps.
      let pixelWorld=h.w*2.0*frame.up.w/dims.y;
      let lod=clamp(log2(max(1.0,hi*alpha*.9/pixelWorld)),1.0,5.0);
      let fade=smoothstep(0.0,.12,edge)*smoothstep(f32(SSR_STEPS),f32(SSR_STEPS)*.75,f32(i));
      if(behind<.22+.02*h.w && q.y>p.y-.03) {
        return vec4f(textureSampleLevel(sceneColor,linearClamp,huv,lod).rgb,fade);
      }
      if(fallback.a==0.0 && q.y>p.y-.03) {
        fallback=vec4f(textureSampleLevel(sceneColor,linearClamp,huv,lod+1.5).rgb,.7*fade);
      }
    }
    previous=t; stepLength*=SSR_GROWTH; t+=stepLength;
  }
  return fallback;
}
struct WaterOut { @location(0) color:vec4f }
@fragment fn fsWater(i:WaterV)->WaterOut {
  let pixel=vec2i(i.clip.xy);
  let dims=vec2f(textureDimensions(sceneColor));
  // Per-sample visibility of the surface against the opaque scene.
  var covered=0.0; var bedDepth=1.0;
  for(var k=0;k<4;k++) {
    let d=textureLoad(sceneDepth,pixel,k);
    if(d<i.clip.z) {covered+=.25; bedDepth=min(bedDepth,d);}
  }
  if(covered==0.0) {discard;}
  let lake=lakeAt(i.world.xz);
  // Only the owning lake's surface draws here: a pool's skirt never covers a
  // neighbour at another level (matches surfaceAt() / waterAt on the CPU).
  if(lake.index<0 || abs(lake.level-i.world.y)>.001) {discard;}
  let eye=frame.eyeTime.xyz; let time=frame.eyeTime.w;
  let toEye=eye-i.world; let distanceM=length(toEye); let v=toEye/distanceM;
  let ray=-v;
  // The bed point behind this pixel and the vertical water column above it.
  let ndc=vec2f(i.clip.x/dims.x*2.0-1.0,1.0-i.clip.y/dims.y*2.0);
  let dir=frame.forward.xyz+frame.right.xyz*(ndc.x*frame.right.w)+frame.up.xyz*(ndc.y*frame.up.w);
  let bedT=select(viewDepth(bedDepth),1.0e4,bedDepth<=0.0);
  let bed=eye+dir*bedT;
  let column=max(0.0,i.world.y-bed.y);
  let path=max(0.0,length(bed-i.world));
  // Wind field: fetch (open water upwind, sampled at 2.5/6/12 m) grows the
  // longer waves, so bays and the windward shore lie calm; the bank's lee
  // and drifting gust patches (cat's paws) modulate the rest.
  let footprint=max(length(dpdx(i.world.xz)),length(dpdy(i.world.xz)));
  let windDir=vec2f(.87,.49);
  let li=u32(max(lake.index,0));
  let open1=smoothstep(-.4,.4,lakeSdf(li,i.world.xz-windDir*2.5));
  let open2=open1*smoothstep(-.4,.4,lakeSdf(li,i.world.xz-windDir*6.0));
  let open3=open2*smoothstep(-.4,.4,lakeSdf(li,i.world.xz-windDir*12.0));
  let fetch=2.5*open1+3.5*open2+6.0*open3;
  let reach=smoothstep(1.0,11.0,fetch);
  let shelter=smoothstep(.0,1.2,i.s)*(.35+.65*reach);
  let gust=lakeNoise(i.world.xz*.075-windDir*time*.55+vec2f(13.1,7.7));
  let fine=lakeNoise(i.world.xz*.31-windDir*time*.9);
  let patchy=smoothstep(.30,.78,gust*.75+fine*.25);
  let gain=vec3f((.06+.94*patchy)*shelter*reach,(.25+.75*patchy)*shelter,.4+.6*shelter);
  let waves=waveSlope(i.world.xz,time,footprint,gain);
  let cells=rippleSlope(i.world.xz,time,footprint,(.15+.85*patchy)*shelter*RIPPLE_CELLS);
  let slope=waves+cells;
  let n=normalize(vec3f(-slope.x,1.0,-slope.y));
  // Unresolved slopes widen the lobe (GGX alpha ~ sqrt(2) x slope rms).
  let alpha=clamp(sqrt(.0006+2.0*slope.z),.025,.45);
  let nv=max(dot(n,v),.001);
  // Fresnel: water F0 = 0.02, integrated against the probe's GGX table.
  let dfg=textureSampleLevel(environmentDFG,leafSampler,vec2f(nv,sqrt(alpha)),0.0).rg;
  let fresnel=.02*dfg.x+dfg.y;
  // Reflection: screen-space ray march, else the sky probe.
  var r=reflect(ray,n);
  r=normalize(vec3f(r.x,max(r.y,.015),r.z));
  let jitter=fract(52.9829189*fract(dot(vec2f(pixel),vec2f(.06711056,.00583715)))+frame.screen.z*.618034);
  let traced=traceReflection(i.world,r,dims,jitter,alpha);
  let probe=skyRadiance(r)*mix(.55,1.0,standSky(i.world+vec3f(0,1.5,0)));
  let reflection=mix(probe,traced.rgb,traced.a);
  // Refraction of the bed: offset the bed sample along the surface slope.
  let bend=vec3f(n.x,0.0,n.z)*min(column,1.2)*.45;
  let refracted=screenUv(bed+bend);
  var bedUv=i.clip.xy/dims;
  if(all(refracted.xy>vec2f(0.0)) && all(refracted.xy<vec2f(1.0))) {
    let d=depthAt(refracted.xy,dims);
    if(d<i.clip.z) {bedUv=refracted.xy;}
  }
  let bedRadiance=textureSampleLevel(sceneColor,linearClamp,bedUv,0.0).rgb;
  // Per-body optics. Humic boreal water (dissolved organic matter plus pure
  // water): absorption (1/m) red < green << blue, so the bed fades to tea
  // brown and is lost within about a metre (Secchi ~1-2 m); weak scattering. Clear: pure-water red absorption plus
  // a little dissolved organic matter in the blue (green forest pond), the
  // bed reads metres down. Bog pool:
  // dark tea, the bed is gone within decimetres and the surface is a mirror.
  // Light reaching the bed crosses the column too.
  let optics=lakeOptics(lake.index);
  var sigmaA=vec3f(.85,1.0,2.6); var sigmaS=vec3f(.020,.022,.012);
  if(optics==1u) {sigmaA=vec3f(.45,.10,.32); sigmaS=vec3f(.030,.035,.025);}
  else if(optics==2u) {sigmaA=vec3f(2.6,3.4,6.2); sigmaS=vec3f(.010,.008,.004);}
  let sigma=sigmaA+sigmaS;
  let viewT=exp(-sigma*path);
  let bedT2=viewT*exp(-sigma*column*1.25);
  let sunVis=visibility(i.world,vec3f(0,1,0));
  let sunColor=vec3f(2.42,2.18,1.78);
  let ambient=irradianceOverPi(vec3f(0,1,0))*standSky(i.world);
  let inscatter=sigmaS/sigma*(ambient*.8+sunColor*sunVis*max(frame.sun.y,0.0)*.18)*(1.0-viewT);
  let body=bedRadiance*bedT2+inscatter;
  // Sun glint: GGX on the filtered ripple normal.
  let l=frame.sun.xyz; let h=normalize(l+v);
  let nl=max(dot(n,l),0.0); let nh=max(dot(n,h),0.0); let vh=max(dot(v,h),0.0);
  let a2=alpha*alpha;
  let den=nh*nh*(a2-1.0)+1.0;
  let ggx=a2/(3.14159*den*den);
  let smith=.5/max(.001,nl*sqrt(nv*nv*(1.0-a2)+a2)+nv*sqrt(nl*nl*(1.0-a2)+a2));
  let fSun=.02+.98*pow(1.0-vh,5.0);
  let glint=sunColor*min(ggx*smith*fSun*nl,40.0)*sunVis;
  var color=body*(1.0-fresnel)+reflection*fresnel+glint;
  // Shore: the film thins to nothing at the waterline (soft contact).
  let film=smoothstep(.0,.03,column);
  let base=textureLoad(sceneColor,pixel,0).rgb;
  color=mix(bedRadiance,color,film);
  color=atmosphere(color,i.world);
  return WaterOut(vec4f(mix(base,color,covered),1.0));
}`;

// Downsample chain of the radiance copy for rough reflections.
export const mipShader=/* wgsl */ `
@group(0) @binding(0) var src:texture_2d<f32>;
@group(0) @binding(1) var smp:sampler;
@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
  let p=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return vec4f(p*2.0-1.0,0.0,1.0);
}
@fragment fn fs(@builtin(position) p:vec4f)->@location(0) vec4f {
  let size=vec2f(textureDimensions(src));
  let uv=(2.0*floor(p.xy)+1.0)/size;
  let o=.5/size;
  let c=textureSampleLevel(src,smp,uv+vec2f(-o.x,-o.y),0.0)+textureSampleLevel(src,smp,uv+vec2f(o.x,-o.y),0.0)+
        textureSampleLevel(src,smp,uv+vec2f(-o.x,o.y),0.0)+textureSampleLevel(src,smp,uv+vec2f(o.x,o.y),0.0);
  return vec4f(min(c.rgb*.25,vec3f(64.0)),1.0);
}`;
export const MIP_LEVELS=6;

export class WaterSystem {
  static async create(r) {
    const world=r.world;
    if(!world.lakeMesh) return null;
    const self=new WaterSystem();
    const d=self.device=r.device;
    self.renderer=r;
    const src=world.lakeMesh.vertices,count=src.length/12;
    const packed=new Float32Array(count*4);
    for(let i=0;i<count;i++) packed.set([src[12*i],src[12*i+1],src[12*i+2],src[12*i+8]],4*i);
    const buffer=(label,data,usage)=>{
      const b=d.createBuffer({label,size:Math.max(16,(data.byteLength+3)&~3),usage,mappedAtCreation:true});
      new Uint8Array(b.getMappedRange()).set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));b.unmap();return b;
    };
    self.vertices=buffer('Lake surface',packed,GPUBufferUsage.VERTEX);
    self.indices=buffer('Lake surface indices',world.lakeMesh.indices,GPUBufferUsage.INDEX);
    self.indexCount=world.lakeMesh.indices.length;
    self.waves=buffer('Lake ripple spectrum',waveTable(),GPUBufferUsage.UNIFORM);
    let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<count;i++)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],packed[4*i+k]);hi[k]=Math.max(hi[k],packed[4*i+k]);}
    self.box=[...lo.map((v,k)=>(v+hi[k])*.5),...lo.map((v,k)=>(hi[k]-v)*.5+.05)];
    const vis=GPUShaderStage.FRAGMENT;
    self.layout=d.createBindGroupLayout({label:'Lake water',entries:[
      {binding:0,visibility:vis,sampler:{type:'filtering'}},
      {binding:1,visibility:vis,texture:{sampleType:'float'}},
      {binding:2,visibility:vis,texture:{sampleType:'depth',multisampled:true}},
      {binding:3,visibility:vis,buffer:{type:'read-only-storage'}},
      {binding:4,visibility:vis,buffer:{type:'uniform'}},
      {binding:6,visibility:vis,sampler:{type:'filtering'}},
      {binding:10,visibility:vis,texture:{viewDimension:'cube'}},
      {binding:11,visibility:vis,texture:{}},
      {binding:12,visibility:vis,buffer:{type:'uniform'}},
      {binding:13,visibility:vis,texture:{viewDimension:'3d'}},
      {binding:14,visibility:vis,buffer:{type:'uniform'}}]});
    // The depth pass writes the depth attachment, so it binds the lake field alone.
    self.depthLayout=d.createBindGroupLayout({label:'Lake water depth',entries:[
      {binding:3,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'read-only-storage'}}]});
    self.depthGroup=d.createBindGroup({label:'Lake water depth',layout:self.depthLayout,entries:[{binding:3,resource:{buffer:r.lakeBuffer}}]});
    self.sampler=d.createSampler({minFilter:'linear',magFilter:'linear',addressModeU:'clamp-to-edge',addressModeV:'clamp-to-edge'});
    const module=d.createShaderModule({label:'Lake water',code:waterShader});
    const mips=d.createShaderModule({label:'Reflection source mips',code:mipShader});
    self.mipPipeline=await d.createRenderPipelineAsync({label:'Reflection source mips',layout:'auto',
      vertex:{module:mips,entryPoint:'vs'},fragment:{module:mips,entryPoint:'fs',targets:[{format:'rgba16float'}]}});
    const vertex={module,buffers:[{arrayStride:16,attributes:[{shaderLocation:0,offset:0,format:'float32x4'}]}]};
    [self.pipeline,self.depthPipeline]=await Promise.all([
      d.createRenderPipelineAsync({label:'Lake water surface',
        layout:d.createPipelineLayout({bindGroupLayouts:[r.globalLayout,self.layout,r.shadowLayout]}),
        vertex:{...vertex,entryPoint:'waterVertex'},fragment:{module,entryPoint:'fsWater',targets:[{format:'rgba16float'}],
          constants:Object.fromEntries(Object.entries(world.waterOptions??{}).filter(([,v])=>Number.isFinite(v)))},
        primitive:{topology:'triangle-list'}}),
      d.createRenderPipelineAsync({label:'Lake water depth',
        layout:d.createPipelineLayout({bindGroupLayouts:[r.globalLayout,self.depthLayout]}),
        vertex:{...vertex,entryPoint:'waterVertex'},fragment:{module,entryPoint:'fsWaterDepth',targets:[]},
        primitive:{topology:'triangle-list'},multisample:{count:4},
        depthStencil:{depthWriteEnabled:true,depthCompare:'greater',format:'depth32float'}})]);
    return self;
  }
  // Resources that follow the frame size or the stand light texture.
  bind() {
    const r=this.renderer,d=this.device;
    if(!this.copy || this.copy.width!==r.width || this.copy.height!==r.height) {
      this.copy?.destroy();
      this.copy=d.createTexture({label:'Radiance under water',size:[r.width,r.height],format:'rgba16float',
        mipLevelCount:MIP_LEVELS,usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT});
      this.mipViews=Array.from({length:MIP_LEVELS},(_,level)=>this.copy.createView({baseMipLevel:level,mipLevelCount:1}));
      this.mipGroups=this.mipViews.slice(0,-1).map(view=>d.createBindGroup({layout:this.mipPipeline.getBindGroupLayout(0),
        entries:[{binding:0,resource:view},{binding:1,resource:this.sampler}]}));
      this.group=null;
    }
    if(this.group && this.groupKey===r.standLight.texture && this.depthKey===r.depth) return;
    this.groupKey=r.standLight.texture;this.depthKey=r.depth;
    const env=r.environment.bindings;
    const entries=[[0,this.sampler],[1,this.copy.createView()],[2,r.depthView],[3,{buffer:r.lakeBuffer}],[4,{buffer:this.waves}],
      [6,r.leafSampler],[10,env[0]],[11,env[1]],[12,env[2]],[13,r.standLight.texture.createView()],[14,{buffer:r.standLight.uniform}]];
    this.group=d.createBindGroup({label:'Lake water resources',layout:this.layout,entries:entries.map(([binding,resource])=>({binding,resource}))});
  }
  visible(planes) {return intersectsBox(planes,...this.box);}
  encode(ctx,planes) {
    if(!this.visible(planes)) return;
    const r=this.renderer;
    this.bind();
    ctx.encoder.copyTextureToTexture({texture:r.hdr},{texture:this.copy},[r.width,r.height]);
    for(let level=1;level<MIP_LEVELS;level++) {
      const mip=ctx.encoder.beginRenderPass({label:'Reflection source mip '+level,colorAttachments:[{view:this.mipViews[level],loadOp:'clear',clearValue:[0,0,0,1],storeOp:'store'}]});
      mip.setPipeline(this.mipPipeline);mip.setBindGroup(0,this.mipGroups[level-1]);mip.draw(3);mip.end();
    }
    const pass=ctx.encoder.beginRenderPass({label:'Lake water',colorAttachments:[{view:r.hdrView,loadOp:'load',storeOp:'store'}]});
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0,r.frameUniform.group);pass.setBindGroup(1,this.group);pass.setBindGroup(2,r.shadowGroup);
    pass.setVertexBuffer(0,this.vertices);pass.setIndexBuffer(this.indices,'uint32');
    pass.drawIndexed(this.indexCount);pass.end();
    const depth=ctx.encoder.beginRenderPass({label:'Lake water depth',colorAttachments:[],
      depthStencilAttachment:{view:r.depthView,depthLoadOp:'load',depthStoreOp:'store'}});
    depth.setPipeline(this.depthPipeline);depth.setBindGroup(0,r.frameUniform.group);depth.setBindGroup(1,this.depthGroup);
    depth.setVertexBuffer(0,this.vertices);depth.setIndexBuffer(this.indices,'uint32');
    depth.drawIndexed(this.indexCount);depth.end();
    ctx.stats.drawCalls+=2;ctx.stats.triangles+=2*this.indexCount/3;ctx.stats.instances+=2;
  }
}
