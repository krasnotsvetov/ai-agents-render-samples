import { DrawList } from './gpu.js';
import { add, scale, lookAt, mul, ortho, reversePerspective, treeMatrix } from './math.js';

const bearings=8, elevations=5, orientations=3;
const minimumElevation=-18, elevationStep=25, tau=2*Math.PI;
const cells=bearings*elevations*orientations, stride=48;
const width=160,height=288,shadowSize=768;
const fitBytes=prototypes=>Math.max(1,prototypes)*cells*stride;

export function createFitTable(device,world) {
  // Before calibration zero log gain and zero contrast are the identity.
  return device.createBuffer({label:'Angular crown radiometry',size:fitBytes(world.variants.length),
    usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
}

export const fitWGSL=/* wgsl */ `
struct TreeFit { gain:vec4f, pivot:vec4f, openSun:vec4f }
@group(1) @binding(18) var<storage,read> treeFits:array<TreeFit>;

fn blendFit(a:TreeFit,b:TreeFit,t:f32)->TreeFit {
  return TreeFit(mix(a.gain,b.gain,t),mix(a.pivot,b.pivot,t),mix(a.openSun,b.openSun,t));
}
fn fitBearing(first:u32,az:f32)->TreeFit {
  let i=u32(floor(az))%${bearings}u;
  return blendFit(treeFits[first+i],treeFits[first+(i+1u)%${bearings}u],fract(az));
}
fn fitElevation(first:u32,az:f32,el:f32)->TreeFit {
  let i=min(${elevations-2}u,u32(floor(el)));
  let k=first+i*${bearings}u;
  return blendFit(fitBearing(k,az),fitBearing(k+${bearings}u,az),el-f32(i));
}
fn crownFit(form:u32,worldView:vec3f,localSunYaw:f32)->TreeFit {
  let sunYaw=atan2(frame.sun.x,frame.sun.z);
  let az=fract((atan2(worldView.x,worldView.z)-sunYaw)/6.28318530718+2.0)*${bearings}.0;
  let el=clamp((degrees(asin(clamp(worldView.y,-1.0,1.0)))-(${minimumElevation}.0))/${elevationStep}.0,0.0,${elevations-1}.0);
  let yaw=fract((sunYaw-localSunYaw)/6.28318530718+2.0)*${orientations}.0;
  let j=u32(floor(yaw))%${orientations}u;
  let start=form*${cells}u;
  return blendFit(fitElevation(start+j*${bearings*elevations}u,az,el),
    fitElevation(start+((j+1u)%${orientations}u)*${bearings*elevations}u,az,el),fract(yaw));
}
`;

const reduceWGSL=/* wgsl */ `
struct TreeFit { gain:vec4f, pivot:vec4f, openSun:vec4f }
@group(0) @binding(0) var geometric:texture_2d<f32>;
@group(0) @binding(1) var proxy:texture_2d<f32>;
@group(0) @binding(2) var<storage,read_write> fits:array<TreeFit>;
@group(0) @binding(3) var<uniform> cell:u32;
@group(0) @binding(4) var neutral:texture_2d<f32>;
@group(0) @binding(5) var exposed:texture_2d<f32>;
var<workgroup> sumOpen:array<vec4f,128>;
var<workgroup> sumRef:array<vec4f,128>;
var<workgroup> sumProxy:array<vec4f,128>;
var<workgroup> sumNeutral:array<vec4f,128>;
var<workgroup> squares:array<vec4f,128>;
fn luminance(rgb:vec3f)->f32 {return dot(rgb,vec3f(.2126,.7152,.0722));}
@compute @workgroup_size(128) fn fit(@builtin(local_invocation_index) lane:u32) {
  let size=textureDimensions(proxy);
  var a=vec4f(0);var b=vec4f(0);var second=vec4f(0);var intercept=vec4f(0);var open=vec4f(0);
  for(var i=lane;i<size.x*size.y;i+=128u) {
    let xy=vec2i(vec2u(i%size.x,i/size.x));
    let r=textureLoad(geometric,xy,0);let p=textureLoad(proxy,xy,0);
    a+=r;b+=p;intercept+=textureLoad(neutral,xy,0);let unshadowed=textureLoad(exposed,xy,0);open+=unshadowed;
    let yr=luminance(r.rgb);let yp=luminance(p.rgb);
    second+=vec4f(yr*yr/max(.01,r.a),yp*yp/max(.01,p.a),yr*luminance(unshadowed.rgb)/max(.01,r.a),0);
  }
  sumRef[lane]=a;sumProxy[lane]=b;squares[lane]=second;sumNeutral[lane]=intercept;sumOpen[lane]=open;
  workgroupBarrier();
  for(var n=64u;n>0u;n/=2u) {
    if(lane<n){sumRef[lane]+=sumRef[lane+n];sumProxy[lane]+=sumProxy[lane+n];squares[lane]+=squares[lane+n];sumNeutral[lane]+=sumNeutral[lane+n];sumOpen[lane]+=sumOpen[lane+n];}
    workgroupBarrier();
  }
  if(lane==0u) {
    let referenceMean=sumRef[0].rgb/max(1.0,sumRef[0].a);let imp=sumProxy[0].rgb/max(1.0,sumProxy[0].a);
    let means=max(vec2f(.001),vec2f(luminance(referenceMean),luminance(imp)));
    let variance=max(vec2f(0),squares[0].xy/max(vec2f(1),vec2f(sumRef[0].a,sumProxy[0].a))-means*means);
    let cv=sqrt(variance)/means;
    let gain=clamp(log2(max(vec3f(.001),referenceMean)/max(vec3f(.001),imp)),vec3f(-1),vec3f(1));
    let contrast=clamp(cv.x/max(.03,cv.y)-1.0,0.0,.38);
    // Pigment scales diffuse radiance. Wax Fresnel and other additive tissue
    // terms persist under a zero-pigment probe and retain their original hue.
    let fraction=clamp(sumNeutral[0].rgb/max(1.0,sumNeutral[0].a)/max(vec3f(.001),referenceMean),vec3f(0),vec3f(1));
    // The unoccluded response loses the contrast from cast shadows while
    // retaining pigment and facet variation. Fit the shared slope from the
    // two geometrically registered luminance images and the intercept in RGB.
    let openMean=sumOpen[0].rgb/max(1.0,sumOpen[0].a);
    let covariance=squares[0].z/max(1.0,sumRef[0].a)-means.x*luminance(openMean);
    let slope=clamp(covariance/max(.000001,variance.x),0.0,1.5);
    let interceptRGB=(openMean-slope*referenceMean)/exp2(gain);
    fits[cell]=TreeFit(vec4f(gain,contrast),vec4f(means.y,fraction),vec4f(interceptRGB,slope));
  }
}`;

// Compare both production representations at the same camera. The slightly
// asymmetric perspective views exercise blending between adjacent captures.
export async function calibrateImpostors(renderer) {
  const d=renderer.device,prototypes=renderer.world.variants;
  const pipeline=await d.createComputePipelineAsync({label:'Fit per-view crown radiance',layout:'auto',
    compute:{module:d.createShaderModule({code:reduceWGSL}),entryPoint:'fit'}});
  const texture=(label,format,size,sampleCount,usage)=>d.createTexture({label,format,size,sampleCount,usage});
  const attachment=GPUTextureUsage.RENDER_ATTACHMENT;
  const hdr=texture('Fit HDR samples','rgba16float',[width,height],4,attachment);
  const depth=texture('Fit camera depth','depth32float',[width,height],4,attachment);
  const images=[0,1,2,3].map(i=>texture('Fit resolved '+i,'rgba16float',[width,height],1,attachment|GPUTextureUsage.TEXTURE_BINDING));
  const imageViews=images.map(t=>t.createView()),hdrView=hdr.createView(),depthView=depth.createView();
  const shadows=texture('Fit far sun cascade','depth24plus',[shadowSize,shadowSize,2],1,attachment|GPUTextureUsage.TEXTURE_BINDING);
  const casterView=shadows.createView({dimension:'2d',baseArrayLayer:1,arrayLayerCount:1});
  const shadowGroup=compare=>d.createBindGroup({layout:renderer.shadowLayout,entries:[
    {binding:0,resource:shadows.createView({dimension:'2d-array'})},
    {binding:1,resource:d.createSampler({compare,minFilter:'linear',magFilter:'linear'})}]});
  const shaded=shadowGroup('less-equal'),exposed=shadowGroup('always');
  const fit=d.createBuffer({label:'Measured crown gains',size:fitBytes(prototypes.length),
    usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
  const params=d.createBuffer({label:'Angular fit grid cell',size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const group=d.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
    {binding:0,resource:imageViews[0]},{binding:1,resource:imageViews[1]},
    {binding:2,resource:{buffer:fit}},{binding:3,resource:{buffer:params}},{binding:4,resource:imageViews[2]},
    {binding:5,resource:imageViews[3]}]});
  const camera=renderer.createFrameUniform('Radiometry camera'),sunCamera=renderer.createFrameUniform('Radiometry light');
  const lists=[new DrawList(d,'Fit coarse geometry'),new DrawList(d,'Fit far proxy'),new DrawList(d,'Fit neutral specular fraction')];
  const sun=renderer.sunDirection,sunYaw=Math.atan2(sun[0],sun[2]);
  let index=0;
  const farSpan=63*shadowSize/2048; // Match runtime far-cascade world texel and depth bias.
  const excludedNear=new Float32Array(16);excludedNear[12]=3;excludedNear[13]=3;excludedNear[15]=1;
  for(const proto of prototypes)for(let yaw=0;yaw<orientations;yaw++) {
    const m=treeMatrix(0,0,0,tau*yaw/orientations,1);
    lists.forEach(l=>l.clear());
    lists[0].add(proto.woodMid,'solid',m);lists[0].add(proto.coarse,'cards',m);
    lists[1].add(proto.billboard,'proxy',m);
    lists[2].add(proto.woodMid,'solid',m,[0,0,0]);lists[2].add(proto.coarse,'cards',m,[0,0,0]);
    lists.forEach(l=>l.upload());
    const center=[0,proto.height*.5,0],lightEye=add(center,scale(sun,110));
    const lightVP=mul(ortho(-farSpan,farSpan,-farSpan,farSpan,1,220),lookAt(lightEye,center));
    renderer.writeFrame(sunCamera,{vp:lightVP,eye:lightEye,time:0,width:shadowSize,height:shadowSize,shadow:true});
    const shadowEncoder=d.createCommandEncoder();
    const caster=shadowEncoder.beginRenderPass({colorAttachments:[],depthStencilAttachment:{view:casterView,depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'}});
    caster.setBindGroup(0,sunCamera.group);caster.setBindGroup(1,renderer.materialGroup);
    lists[0].draw(caster,renderer.shadowPipelines);caster.end();d.queue.submit([shadowEncoder.finish()]);
    for(let j=0;j<elevations;j++)for(let a=0;a<bearings;a++,index++) {
      const e=(minimumElevation+elevationStep*j)*Math.PI/180,heading=sunYaw+tau*a/bearings;
      const dir=[Math.sin(heading)*Math.cos(e),Math.sin(e),Math.cos(heading)*Math.cos(e)];
      const radius=proto.radius,halfDepth=radius*Math.cos(e)+.5*proto.height*Math.abs(Math.sin(e));
      // Preserve the pixel footprint and perspective of small crowns at the whole-tree switch.
      const distance=Math.max(2.2*proto.height,24+halfDepth),eye=add(center,scale(dir,distance));
      const halfExtent=Math.max(radius*height/width,proto.height*.5*Math.cos(e)+radius*Math.abs(Math.sin(e)));
      const fov=2*Math.atan(Math.max(height/1080*Math.tan(Math.PI/6),1.05*halfExtent/Math.max(1,distance-halfDepth)))*180/Math.PI;
      const vp=mul(reversePerspective(fov,width/height,.001,780),lookAt(eye,center));
      renderer.writeFrame(camera,{vp,eye,time:0,width,height});
      camera.data.set(excludedNear,16);camera.data.set(lightVP,32);d.queue.writeBuffer(camera.buffer,0,camera.data);
      d.queue.writeBuffer(params,0,new Uint32Array([index]));
      const enc=d.createCommandEncoder();
      for(let tier=0;tier<images.length;tier++) {
        const pass=enc.beginRenderPass({colorAttachments:[{view:hdrView,resolveTarget:imageViews[tier],clearValue:[0,0,0,0],loadOp:'clear',storeOp:'discard'}],
          depthStencilAttachment:{view:depthView,depthClearValue:0,depthLoadOp:'clear',depthStoreOp:'discard'}});
        pass.setBindGroup(0,camera.group);pass.setBindGroup(1,renderer.materialGroup);pass.setBindGroup(2,tier===3?exposed:shaded);
        lists[tier===3?0:tier].draw(pass,renderer.mainPipelines);pass.end();
      }
      const reduce=enc.beginComputePass();reduce.setPipeline(pipeline);reduce.setBindGroup(0,group);
      reduce.dispatchWorkgroups(1);reduce.end();d.queue.submit([enc.finish()]);
    }
  }
  const done=d.createCommandEncoder();done.copyBufferToBuffer(fit,0,renderer.treeFit,0,fit.size);d.queue.submit([done.finish()]);
  [hdr,depth,...images,shadows,fit,params,camera.buffer,sunCamera.buffer,...lists.map(l=>l.buffer)].forEach(r=>r.destroy());
}
