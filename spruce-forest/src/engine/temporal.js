// Reproject the last resolved radiance with the current front depth. History
// stays in linear HDR, before metering and tone mapping. Alpha records the
// front reversed depth for rejection at disocclusions.
import {fullScreenVertex} from './gpu.js';
import {mul,inverse} from './math.js';

export const temporalShader=fullScreenVertex+/* wgsl */ `
struct Reprojection { toPrevious:mat4x4f, flags:vec4f }
@group(0) @binding(0) var current:texture_2d<f32>;
@group(0) @binding(1) var depth:texture_depth_multisampled_2d;
@group(0) @binding(2) var history:texture_2d<f32>;
@group(0) @binding(3) var linearClamp:sampler;
@group(0) @binding(4) var<uniform> reproj:Reprojection;
fn toYCoCg(c:vec3f)->vec3f {
  return vec3f(dot(c,vec3f(.25,.5,.25)),.5*(c.r-c.b),.5*c.g-.25*(c.r+c.b));
}
fn fromYCoCg(c:vec3f)->vec3f {return vec3f(c.x+c.y-c.z,c.x+c.z,c.x-c.y-c.z);}
// Five bilinear samples reconstruct a separable Catmull–Rom history kernel.
// Pair its two positive middle weights, omit the four small corner lobes and
// normalize so a constant radiance is preserved exactly.
fn groundHistory(uv:vec2f,dims:vec2f)->vec3f {
  let pixel=uv*dims;
  let p1=floor(pixel-.5)+.5;
  let f=pixel-p1;
  let w0=f*(-.5+f*(1.0-.5*f));
  let w1=1.0+f*f*(-2.5+1.5*f);
  let w2=f*(.5+f*(2.0-1.5*f));
  let w3=f*f*(-.5+.5*f);
  let middle=w1+w2;
  let p12=(p1+w2/middle)/dims;
  let p0=(p1-1.0)/dims;
  let p3=(p1+2.0)/dims;
  let c=textureSampleLevel(history,linearClamp,p12,0.0).rgb*(middle.x*middle.y);
  let l=textureSampleLevel(history,linearClamp,vec2f(p0.x,p12.y),0.0).rgb*(w0.x*middle.y);
  let r=textureSampleLevel(history,linearClamp,vec2f(p3.x,p12.y),0.0).rgb*(w3.x*middle.y);
  let t=textureSampleLevel(history,linearClamp,vec2f(p12.x,p0.y),0.0).rgb*(middle.x*w0.y);
  let b=textureSampleLevel(history,linearClamp,vec2f(p12.x,p3.y),0.0).rgb*(middle.x*w3.y);
  return (c+l+r+t+b)/(middle.x+middle.y*(w0.x+w3.x));
}
@fragment fn resolve(@builtin(position) pos:vec4f)->@location(0) vec4f {
  let pixel=vec2i(pos.xy);
  let dims=vec2f(textureDimensions(current));
  let uv=pos.xy/dims;
  var z=0.0;
  for(var i=0u;i<4u;i++){z=max(z,textureLoad(depth,pixel,i32(i)));}
  let sampleColor=textureLoad(current,pixel,0);
  let source=sampleColor.rgb;
  let tag=sampleColor.a;
  var uniformSurface=tag==2.0 || tag==3.125;
  let previousClip=reproj.toPrevious*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),z,1);
  let previousUv=previousClip.xy*(vec2f(.5,-.5)/max(.000001,previousClip.w))+.5;
  if(reproj.flags.x==0.0 || previousClip.w<=0.0 || any(previousUv<=vec2f(0)) || any(previousUv>=vec2f(1))) {
    return vec4f(source,z);
  }
  let previous=textureSampleLevel(history,linearClamp,previousUv,0.0);
  let expected=max(0.0,previousClip.z/previousClip.w);
  let relativeDiff=abs(previous.a-expected)/max(.0000005,max(expected,previous.a));
  let depthWeight=1.0-smoothstep(.04,.31,relativeDiff);
  let c=toYCoCg(source);
  var lo=c;var hi=c;var mean=c;var second=c*c;
  // A cross excludes diagonally adjacent sky leaking through a thin stem.
  var offsets=array<vec2i,4>(vec2i(-1,0),vec2i(1,0),vec2i(0,1),vec2i(0,-1));
  for(var k=0u;k<4u;k++){
    let q=clamp(pixel+offsets[k],vec2i(0),vec2i(dims)-1);
    let neighbor=textureLoad(current,q,0);
    uniformSurface=uniformSurface && neighbor.a==tag;
    let s=toYCoCg(neighbor.rgb);
    lo=min(lo,s);hi=max(hi,s);mean+=s;second+=s*s;
  }
  mean*=.2;
  let sigma=sqrt(max(vec3f(0),second*.2-mean*mean));
  let pad=vec3f(.0015)+.055*sigma;
  lo=max(lo-pad,mean-1.6*sigma-pad);hi=min(hi+pad,mean+1.6*sigma+pad);
  var historyColor=previous.rgb;
  if(uniformSurface && depthWeight>.96) {
    historyColor=groundHistory(previousUv,dims);
  }
  let clipped=fromYCoCg(clamp(toYCoCg(historyColor),lo,hi));
  let pixelsMoved=length((previousUv-uv)*dims);
  let base=mix(.85,.65,smoothstep(1.0,20.0,pixelsMoved));
  // Stochastic sample coverage can select different silhouettes at rest.
  // Motion and disocclusion make the measured depth rejection stringent.
  let support=mix(max(.52,depthWeight),depthWeight,smoothstep(.6,2.4,pixelsMoved));
  return vec4f(max(vec3f(0),mix(source,clipped,base*support*reproj.flags.x)),z);
}`;

// A centered sequence begins at the exact requested projection following a cut.
const samples=[[0,0],[-.375,.125],[.125,-.375],[.375,.375],[-.125,-.125],[-.4375,-.3125],[.3125,-.0625],[-.0625,.4375]];
export class TemporalResolve {
  static async create(device) {
    const self=new TemporalResolve();
    self.device=device;
    self.sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
    self.uniform=device.createBuffer({label:'Temporal reprojection',size:80,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    const module=device.createShaderModule({label:'Temporal radiance reconstruction',code:temporalShader});
    self.pipeline=await device.createRenderPipelineAsync({label:'Resolve temporal samples',layout:'auto',
      vertex:{module,entryPoint:'screenVertex'},fragment:{module,entryPoint:'resolve',targets:[{format:'rgba16float'}]}});
    return self;
  }
  resize(w,h,color,depth) {
    this.textures?.forEach(t=>t.destroy());
    this.textures=[0,1].map(i=>this.device.createTexture({label:'Radiance history '+i,size:[w,h],format:'rgba16float',
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}));
    this.views=this.textures.map(t=>t.createView());
    this.groups=this.views.map((_,i)=>this.device.createBindGroup({layout:this.pipeline.getBindGroupLayout(0),entries:[
      {binding:0,resource:color},{binding:1,resource:depth},{binding:2,resource:this.views[1-i]},
      {binding:3,resource:this.sampler},{binding:4,resource:{buffer:this.uniform}}]}));
    this.previous=null;this.phase=0;this.index=1;
  }
  prepare(vp,eye,forward,fov,time,revision,w,h) {
    const p=this.previous;
    // A fast continuous dolly should shed history gradually. A binary metre
    // threshold switched both the coverage pattern and filtering in one frame.
    const delta=p?Math.hypot(...eye.map((v,k)=>v-p.eye[k])):Infinity;
    const valid=p&&delta<8&&
      forward.reduce((v,x,i)=>v+x*p.forward[i],0)>.94&&Math.abs(fov-p.fov)<3&&Math.abs(time-p.time)<.22&&revision===p.revision;
    this.phase=valid?(this.phase+1)%samples.length:0;
    this.index=1-this.index;
    const [x,y]=samples[this.phase];
    const jittered=new Float32Array(vp);
    for(let i=0;i<16;i+=4){jittered[i]+=vp[i+3]*2*x/w;jittered[i+1]+=vp[i+3]*2*y/h;}
    const data=new Float32Array(20);
    if(valid) data.set(mul(p.vp,inverse(jittered)));
    data[16]=valid?Math.min(1,(8-delta)/5):0;this.device.queue.writeBuffer(this.uniform,0,data);
    this.previous={vp:jittered,eye:[...eye],forward,fov,time,revision};
    return jittered;
  }
  encode(encoder) {
    const pass=encoder.beginRenderPass({label:'Temporal radiance resolve',colorAttachments:[{view:this.views[this.index],
      clearValue:[0,0,0,0],loadOp:'clear',storeOp:'store'}]});
    pass.setPipeline(this.pipeline);pass.setBindGroup(0,this.groups[this.index]);pass.draw(3);pass.end();
  }
}
