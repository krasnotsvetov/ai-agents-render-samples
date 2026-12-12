import { fitWGSL } from './impostorFit.js';
import { compressImpostors } from './impostorCompression.js';
import { globals, commonVertex, lighting } from './shaders.js';
import { identity, mul, ortho, lookAt, add, scale } from './math.js';
import { DrawList } from './gpu.js';
import { DIRECT_RANGE, SUN_VIEWS } from './impostorTransfer.js';

export const AZIMUTHS=12;
const ELEVATIONS=[-18,7,32,57,82];
const VIEWS=AZIMUTHS*ELEVATIONS.length;
const RES=[192,384];
const SUN_RES=768;

export function billboardMesh(radius,height,id) {
  const vertices=[];
  for(const [x,y,u,v] of [[-1,0,0,1],[1,0,1,1],[-1,1,0,0],[1,1,1,0]])
    vertices.push(x*radius,y*height,0,0,0,1,u,v,height,radius,id,8);
  return {vertices:Float32Array.from(vertices),indices:new Uint32Array([0,1,2,2,1,3])};
}

export const impostorShader=/* wgsl */ `diagnostic(off, derivative_uniformity);\n`+globals+commonVertex+lighting+fitWGSL+/* wgsl */ `
@group(1) @binding(6) var leafSampler: sampler;
@group(1) @binding(7) var treeSky: texture_2d_array<f32>;
@group(1) @binding(8) var treeTransfer: texture_2d_array<f32>;
@group(1) @binding(9) var treeAux: texture_2d_array<f32>;
const tau=6.28318530718;
struct Proxy {
  @builtin(position) clip: vec4f,
  @location(0) pos0: vec3f, @location(1) pos1: vec3f, @location(2) pos2: vec3f,
  @location(3) slope0: vec3f, @location(4) slope1: vec3f,
  @location(5) slope2: vec3f, @location(6) @interpolate(flat) layers: vec3i,
  @location(7) @interpolate(flat) weights: vec3f, @location(8) @interpolate(flat) sunIndex: f32,
  @location(9) world: vec3f, @location(10) @interpolate(flat) tintAndSlope: vec4f,
  @location(11) @interpolate(flat) seed: u32, @location(12) @interpolate(flat) lod:vec3f,
  @location(13) @interpolate(flat) crown:vec4f,
  @location(14) @interpolate(flat) gain:vec4f, @location(15) @interpolate(flat) pivotAndSun:vec4f,
}
struct ProjectedPoint { p: vec3f, slope: vec3f, layer: i32 }
fn captureCoord(localPlane:vec3f, localView:vec3f, r:f32, h:f32, az:i32, elev:i32) -> ProjectedPoint {
  let a = tau*f32(az)/${AZIMUTHS}.0;
  let e = radians(${ELEVATIONS[0]}.0+f32(elev)*${ELEVATIONS[1]-ELEVATIONS[0]}.0);
  let d = vec3f(sin(a)*cos(e),sin(e),cos(a)*cos(e));
  let right = vec3f(cos(a),0,-sin(a));
  let up = cross(d,right);
  let span = h*cos(e)+2.0*r*abs(sin(e));
  let depth = 2.0*r*cos(e)+h*abs(sin(e))+.16;
  let scale2 = vec2f(.5/r,-1.0/span);
  let uv = .5+vec2f(dot(localPlane,right),dot(localPlane,up))*scale2;
  let z = .5+dot(localPlane,d)/depth;
  let slope = vec3f(vec2f(dot(localView,right),dot(localView,up))*scale2,dot(localView,d)/depth);
  return ProjectedPoint(vec3f(uv,z),slope,elev*${AZIMUTHS}+az%${AZIMUTHS});
}
@vertex fn proxyVertex(i:Input) -> Proxy {
  let h=i.color.x; let r=i.color.y;
  let m=mat3x3f(i.a.xyz,i.b.xyz,i.c.xyz);
  let cofactor=mat3x3f(cross(i.b.xyz,i.c.xyz),cross(i.c.xyz,i.a.xyz),cross(i.a.xyz,i.b.xyz));
  let inv=transpose(cofactor)*(1.0/dot(i.a.xyz,cofactor[0]));
  let center=i.d.xyz+i.b.xyz*(h*.5);
  let sunPass=frame.screen.w>.5;
  let localEye=inv*(frame.eyeTime.xyz-center);
  let localSun=inv*frame.sun.xyz;
  let localView=normalize(select(localEye,localSun,sunPass));
  let yaw=atan2(localView.x,localView.z);
  let elev=asin(clamp(localView.y,-1.0,1.0));
  let radial=vec3f(sin(yaw),0,cos(yaw));
  let right=vec3f(cos(yaw),0,-sin(yaw));
  // Anchor the reference plane on the stem from the roots to the apex.
  // Tilting only for steep overhead views keeps sparse axial features in all
  // three source images registered even where there is no foliage depth.
  let tilt=sign(elev)*max(0.0,abs(elev)-radians(41.0));
  let up=vec3f(0,cos(tilt),0)-radial*sin(tilt);
  let span=(h*cos(elev)+2.0*r*abs(sin(elev)))/cos(elev-tilt);
  let guard=select(1.0+min(.24,r/max(1.0,length(localEye))),1.0,sunPass);
  let localPlane=(right*i.p.x+up*(.5-i.uv.y)*span)*guard;
  let world=center+m*localPlane;
  let ray=select(localEye-localPlane,localSun,sunPass);
  // Triangulate each angular cell. Neighboring cells agree on their shared
  // edges, including when a camera walks continuously across north.
  let a=fract(yaw/tau+1.0)*${AZIMUTHS}.0;
  let e=clamp((degrees(elev)-(${ELEVATIONS[0]}.0))/${ELEVATIONS[1]-ELEVATIONS[0]}.0,0.0,${ELEVATIONS.length-1}.0);
  let a0=i32(floor(a));let e0=min(${ELEVATIONS.length-2},i32(floor(e)));
  let x=fract(a); let y=e-f32(e0); let upper=x+y>1.0;
  let p0=captureCoord(localPlane,ray,r,h,select(a0,a0+1,upper),select(e0,e0+1,upper));
  let p1=captureCoord(localPlane,ray,r,h,a0+1,e0);
  let p2=captureCoord(localPlane,ray,r,h,a0,e0+1);
  let w=select(vec3f(1.0-x-y,x,y),vec3f(x+y-1.0,1.0-y,1.0-x),upper);
  let sunYaw=atan2(localSun.x,localSun.z);
  var o:Proxy;
  o.clip=frame.viewProjection*vec4f(world+windOffset(world),1.0);
  o.pos0=p0.p; o.pos1=p1.p; o.pos2=p2.p;
  o.slope0=p0.slope; o.slope1=p1.slope; o.slope2=p2.slope;
  o.layers=vec3i(p0.layer,p1.layer,p2.layer)+i32(round(i.color.z))*${VIEWS};
  let sharpen=w*w;
  o.weights=sharpen/max(.001,dot(sharpen,vec3f(1))); o.sunIndex=fract(sunYaw/tau+1.0)*${SUN_VIEWS}.0;
  let fit=crownFit(u32(round(i.color.z)),normalize(frame.eyeTime.xyz-center),sunYaw);
  o.gain=vec4f(exp2(fit.gain.rgb),fit.gain.w);o.pivotAndSun=vec4f(fit.pivot.x,fit.openSun.xyz);
  o.crown=vec4f(center,r*max(length(i.a.xyz),length(i.c.xyz)));
  o.world=world; o.lod=i.properties.yzw; o.tintAndSlope=vec4f(mix(vec3f(i.a.w,i.b.w,i.c.w),vec3f(1),fit.pivot.yzw),fit.openSun.w);
  o.seed=foliageHash(bitcast<u32>(i.d.x)^bitcast<u32>(i.d.z)^u32(i.color.z));
  return o;
}
fn parallaxUV(p:vec3f,slope:vec3f,layer:i32)->vec2f {
  // Estimate the front-depth moment over a shoot-sized footprint. A tiny
  // branch gap must not send its ray all the way to the back of the tree.
  let moment=textureSampleLevel(treeAux,leafSampler,p.xy,layer,3.0).ba;
  let relief=(moment.y/max(.004,moment.x)-p.z)*smoothstep(.0,.08,moment.x);
  return p.xy+clamp(slope.xy*(relief/max(.0001,slope.z)),vec2f(-.19),vec2f(.19));
}
struct TreeLight { sky:vec3f, sun:vec3f, coverage:f32, depthMoment:f32 }
fn readAppearance(p:vec3f,slope:vec3f,layer:i32,sunIndex:f32,weight:f32) -> TreeLight {
  if(weight<.003 || any(p.xy<vec2f(-.2)) || any(p.xy>vec2f(1.2))){return TreeLight(vec3f(0),vec3f(0),0,0);}
  let dx=dpdx(p.xy); let dy=dpdy(p.xy);
  let uv=parallaxUV(p,slope,layer);
  if(any(uv<vec2f(0)) || any(uv>vec2f(1))){return TreeLight(vec3f(0),vec3f(0),0,0);}
  let aux=textureSampleGrad(treeAux,leafSampler,uv,layer,dx,dy);
  let cov=aux.b;
  if(cov<.006){return TreeLight(vec3f(0),vec3f(0),0,0);}
  let ambient=textureSampleGrad(treeSky,leafSampler,uv,layer,dx,dy);
  let bank=textureSampleGrad(treeTransfer,leafSampler,uv,layer,dx,dy);
  var response=array<f32,${SUN_VIEWS}>(bank.r,bank.g,bank.b,bank.a,ambient.a);
  let lo=i32(floor(sunIndex))%${SUN_VIEWS};let hi=(lo+1)%${SUN_VIEWS};
  let directY=mix(response[lo],response[hi],fract(sunIndex));
  let meanY=(dot(bank,vec4f(1))+ambient.a)/${SUN_VIEWS}.0;
  let meanGreen=max(0.0,(meanY-dot(aux.rg,vec2f(.2126,.0722)))/.7152);
  let meanDirect=vec3f(aux.r,meanGreen,aux.g);
  let direct=meanDirect*(${DIRECT_RANGE}*directY/max(.00001,meanY));
  return TreeLight(ambient.rgb*weight,direct*weight,cov*weight,weight*(aux.a-p.z*cov)/max(.0001,slope.z));
}
// Self-shadowing is already present in the directional transfer. Query the
// scene cascade on the sunward edge of this crown to receive shadows from
// neighbouring trees. Starting on its own billboard would count the tree twice.
fn crownSunWeights(p:vec3f,crown:vec4f,standTransmission:f32)->vec2f {
  // Geometry relinquishes self-shadow to the stand volume at the cascade
  // boundary. Use the same receiver and transition for a reconstructed tree.
  let receiver=frame.shadowFar*vec4f(p,1);
  let edge=max(abs(receiver.x),abs(receiver.y));
  let volume=select(1.0,smoothstep(.72,.995,edge),receiver.z>0.0 && receiver.z<1.0);
  if(volume>=1.0){return vec2f(0,standTransmission);}
  if(frame.sun.w==0.0){return vec2f(1.0-volume,volume);}
  let sun=frame.sun.xyz;
  let lateral=p.xz-crown.xz;
  let ray=normalize(sun.xz);
  let along=dot(lateral,ray);
  let side=lateral-ray*along;
  let exitDistance=(sqrt(max(0.0,crown.w*crown.w-dot(side,side)))-along)/max(.1,length(sun.xz));
  let query=p+sun*(max(.0,exitDistance)+.25);
  let near=frame.shadowNear*vec4f(query,1);
  let far=frame.shadowFar*vec4f(query,1);
  let useNear=max(abs(near.x),abs(near.y))<.94;
  let clip=select(far,near,useNear);
  if(max(abs(clip.x),abs(clip.y))>=1.0 || clip.z<=0.0 || clip.z>=1.0) {
    return vec2f((1.0-volume)*standSun(query),volume*standTransmission);
  }
  let v=textureSampleCompareLevel(shadowTexture,shadowSampler,clip.xy*vec2f(.5,-.5)+.5,select(1,0,useNear),clip.z-.0005);
  return vec2f((1.0-volume)*v,volume*standTransmission);
}
struct Masked { @location(0) color:vec4f, @builtin(sample_mask) mask:u32 }
@fragment fn fsProxy(i:Proxy)->Masked {
  let a=readAppearance(i.pos0,i.slope0,i.layers.x,i.sunIndex,i.weights.x);
  let b=readAppearance(i.pos1,i.slope1,i.layers.y,i.sunIndex,i.weights.y);
  let c=readAppearance(i.pos2,i.slope2,i.layers.z,i.sunIndex,i.weights.z);
  let coverage=a.coverage+b.coverage+c.coverage;
  var mask=foliageMask4(min(coverage*1.035,1.0),vec2u(i.clip.xy),coverageLayer(i.seed));
  if(i.lod.y!=0.0) {
    let fine=foliageMask4(i.lod.x,vec2u(i.clip.xy),coverageLayer(u32(i.lod.z)));
    mask &= select(15u^fine,fine,i.lod.y>0.0);
  }
  if(mask==0u){discard;}
  let depthOffset=(a.depthMoment+b.depthMoment+c.depthMoment)/max(.01,coverage);
  let ray=frame.eyeTime.xyz-i.world;
  let surfacePos=i.world+ray*clamp(depthOffset,-.35,.35);
  let sky=a.sky+b.sky+c.sky;let sun=a.sun+b.sun+c.sun;
  let yr=dot((sky+sun)/max(.01,coverage),vec3f(.2126,.7152,.0722));
  let contrast=clamp(1.0+i.gain.w*(1.0-i.pivotAndSun.x/max(.005,yr)),.65,1.38);
  let transmission=standVisibility(surfacePos);
  let weights=crownSunWeights(surfacePos,i.crown,transmission.y);
  let exposedSun=max(vec3f(0), (sky+sun)*i.tintAndSlope.w+coverage*i.pivotAndSun.yzw-sky);
  let radiance=sky*transmission.x+sun*weights.x+exposedSun*weights.y;
  let color=radiance*i.gain.rgb*i.tintAndSlope.xyz*contrast/max(.01,coverage);
  return Masked(vec4f(atmosphere(color,surfacePos),1),mask);
}
fn shadowSample(p:vec3f,slope:vec3f,layer:i32,w:f32)->vec2f {
  if(w<.003){return vec2f(0);}
  let uv=parallaxUV(p,slope,layer);
  if(any(uv<vec2f(0)) || any(uv>vec2f(1))){return vec2f(0);}
  let moment=textureSampleGrad(treeAux,leafSampler,uv,layer,dpdx(p.xy),dpdy(p.xy)).ba;
  // slope.z is capture-depth change for one metre along the world sun ray.
  return w*vec2f(moment.x,(moment.y-p.z*moment.x)/max(.001,slope.z));
}
@fragment fn fsProxyShadow(i:Proxy)->@builtin(frag_depth) f32 {
  let sample=shadowSample(i.pos0,i.slope0,i.layers.x,i.weights.x)
            +shadowSample(i.pos1,i.slope1,i.layers.y,i.weights.y)
            +shadowSample(i.pos2,i.slope2,i.layers.z,i.weights.z);
  // A stochastic binary caster preserves fractional needle coverage under PCF.
  let threshold=(f32(foliageHash(i.seed^(u32(i.clip.x)+4099u*u32(i.clip.y)))&255u)+.5)/256.0;
  if(sample.x<threshold){discard;}
  let p=i.world+frame.sun.xyz*(sample.y/max(.001,sample.x));
  return clamp((frame.viewProjection*vec4f(p+windOffset(p),1.0)).z,0.0,1.0);
}`;

function captureCamera(height,radius,elevation,azimuth) {
  const center=[0,height/2,0];
  const ce=Math.cos(elevation),se=Math.sin(elevation);
  const dir=[Math.sin(azimuth)*ce,se,Math.cos(azimuth)*ce];
  const eye=add(center,scale(dir,55));
  const halfHeight=.5*height*ce+radius*Math.abs(se);
  const halfDepth=radius*ce+.5*height*Math.abs(se)+.08;
  const projection=ortho(-radius,radius,-halfHeight,halfHeight,55-halfDepth,55+halfDepth);
  return {eye,vp:mul(projection,lookAt(eye,center)),dir};
}

function renderLightViews(renderer,list,proto,camera,depth,matrixBuffer) {
  const data=new Float32Array(SUN_VIEWS*20);
  const elevation=Math.asin(renderer.sunDirection[1]);
  for(let k=0;k<SUN_VIEWS;k++) {
    const capture=captureCamera(proto.height,proto.radius,elevation,2*Math.PI*k/SUN_VIEWS);
    data.set(capture.vp,16*k); data.set([...capture.dir,0],16*SUN_VIEWS+4*k);
    renderer.writeFrame(camera,{...capture,time:0,width:SUN_RES,height:SUN_RES,shadow:true});
    const encoder=renderer.device.createCommandEncoder({label:'Crown sun visibility '+k});
    const attachment=depth.createView({dimension:'2d',baseArrayLayer:k,arrayLayerCount:1});
    const pass=encoder.beginRenderPass({colorAttachments:[],depthStencilAttachment:{view:attachment,
      depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'}});
    pass.setBindGroup(0,camera.group); pass.setBindGroup(1,renderer.materialGroup);
    list.draw(pass,renderer.shadowPipelines); pass.end(); renderer.device.queue.submit([encoder.finish()]);
  }
  renderer.device.queue.writeBuffer(matrixBuffer,0,data);
}

// Store sky RGB, five sun luminances and two mean sun colour channels. All
// quantities are premultiplied by coverage and filtered in linear light.
export async function bakeImpostors(renderer,prototypes) {
  const {device,loader}=renderer;
  const [width,height]=RES, layers=prototypes.length*VIEWS;
  const formats=Array(3).fill('rgba8unorm-srgb');
  const labels=['Tree sky and fifth sun luminance','Tree sun luminances','Tree mean sun colour, coverage and front depth'];
  const out=formats.map((format,i)=>device.createTexture({label:labels[i],format,size:[width,height,layers],
    viewFormats:i<2&&format.endsWith('srgb')?['rgba8unorm']:[],
    mipLevelCount:1+Math.floor(Math.log2(Math.max(width,height))),
    usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}));
  const ms=(label,format)=>device.createTexture({label,size:[width,height],format,sampleCount:4,usage:GPUTextureUsage.RENDER_ATTACHMENT});
  const attachments=formats.map((format,i)=>ms('Capture target '+i,format)), depth=ms('Capture Z','depth24plus');
  const colors=attachments.map(t=>t.createView()),depthView=depth.createView();
  const camera=renderer.createFrameUniform('Prototype capture camera');
  const sunDepth=device.createTexture({label:'Prototype directional visibility',size:[SUN_RES,SUN_RES,SUN_VIEWS],format:'depth24plus',
    usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
  const sampler=device.createSampler({compare:'less-equal',minFilter:'linear',magFilter:'linear'});
  const lightGroup=device.createBindGroup({layout:renderer.shadowLayout,entries:[
    {binding:0,resource:sunDepth.createView({dimension:'2d-array'})},{binding:1,resource:sampler}]});
  const matrices=device.createBuffer({label:'Capture light transforms',size:SUN_VIEWS*80,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const params=device.createBindGroup({layout:renderer.captureLayout,entries:[{binding:0,resource:{buffer:matrices}}]});
  const list=new DrawList(device,'Baked prototype');
  let layer=0;
  for(const proto of prototypes) {
    list.clear();list.add(proto.woodMid,'solid',identity());list.add(proto.mid,'cards',identity());list.upload();
    renderLightViews(renderer,list,proto,camera,sunDepth,matrices);
    for(const angle of ELEVATIONS)for(let j=0;j<AZIMUTHS;j++,layer++) {
      const capture=captureCamera(proto.height,proto.radius,angle*Math.PI/180,j*Math.PI*2/AZIMUTHS);
      renderer.writeFrame(camera,{...capture,time:0,width,height});
      const encoder=device.createCommandEncoder({label:'Prototype camera view '+layer});
      const pass=encoder.beginRenderPass({colorAttachments:out.map((t,i)=>({view:colors[i],
        resolveTarget:t.createView({dimension:'2d',baseArrayLayer:layer,arrayLayerCount:1,baseMipLevel:0,mipLevelCount:1}),
        clearValue:[0,0,0,0],loadOp:'clear',storeOp:'discard'})),
        depthStencilAttachment:{view:depthView,depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'discard'}});
      pass.setBindGroup(0,camera.group);pass.setBindGroup(1,renderer.materialGroup);
      pass.setBindGroup(2,lightGroup);pass.setBindGroup(3,params);
      list.draw(pass,renderer.bakePipelines);pass.end();device.queue.submit([encoder.finish()]);
    }
  }
  for(const texture of out)loader.generateMips(texture);
  for(const resource of [...attachments,depth,camera.buffer,list.buffer,matrices,sunDepth])resource.destroy();
  // A small coverage/depth error at mip 3 displaces the later material tap.
  // Keep the visibility moments at their captured precision.
  const [sky,sun,visibility]=out;
  const lighting=await compressImpostors(device,[sky,sun]);
  return [...lighting,visibility];
}
