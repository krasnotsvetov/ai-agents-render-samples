// Probe radiance is linear HDR, in a canonical +Z solar azimuth. Each cube
// level is integrated separately against GGX rather than box-filtered.
export async function loadEnvironment(device) {
  const response=await fetch('assets/environment/kloofendal.env');
  if(!response.ok)throw new Error('Sky probe download failed ('+response.status+')');
  const buffer=await response.arrayBuffer();
  const header=new Uint32Array(buffer,0,8);
  const [,version,size,levels,lutWidth,lutHeight,coefficients]=header;
  if(header[0]!==0x564e4553||version!==1||coefficients!==9||size<2||levels!==1+Math.log2(size)) {
    throw new Error('Invalid daylight probe');
  }
  let offset=32;
  const sh=device.createBuffer({label:'Daylight cosine irradiance SH',size:coefficients*16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  device.queue.writeBuffer(sh,0,new Uint8Array(buffer,offset,sh.size));offset+=sh.size;
  const usage=GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST;
  const cube=device.createTexture({label:'Prefiltered daylight radiance',size:[size,size,6],mipLevelCount:levels,format:'rgba16float',usage});
  for(let level=0;level<levels;level++) {
    const width=Math.max(1,size>>level),bytes=width*width*6*8;
    device.queue.writeTexture({texture:cube,mipLevel:level},new Uint8Array(buffer,offset,bytes),
      {bytesPerRow:8*width,rowsPerImage:width},[width,width,6]);
    offset+=bytes;
  }
  const lut=device.createTexture({label:'Integrated Smith-GGX DFG',size:[lutWidth,lutHeight],format:'rg16float',usage});
  if(buffer.byteLength-offset!==lutWidth*lutHeight*4)throw new Error('Invalid DFG table length');
  device.queue.writeTexture({texture:lut},new Uint8Array(buffer,offset),{bytesPerRow:lutWidth*4},[lutWidth,lutHeight]);
  return {cube,lut,sh,bindings:[cube.createView({dimension:'cube'}),lut.createView(),{buffer:sh}]};
}

export const environmentWGSL=/* wgsl */ `
@group(1) @binding(10) var environmentCube:texture_cube<f32>;
@group(1) @binding(11) var environmentDFG:texture_2d<f32>;
struct DiffuseProbe { coeff:array<vec4f,9> }
@group(1) @binding(12) var<uniform> daylight:DiffuseProbe;

fn probeDirection(world:vec3f)->vec3f {
  let towards=normalize(frame.sun.xz);
  return vec3f(dot(world.xz,vec2f(towards.y,-towards.x)),world.y,dot(world.xz,towards));
}
fn irradianceOverPi(n:vec3f)->vec3f {
  let a=daylight.coeff[0].rgb*.28209479;
  let b=.48860251*(n.x*daylight.coeff[1].rgb+n.y*daylight.coeff[2].rgb+n.z*daylight.coeff[3].rgb);
  let c=1.09254843*(n.x*n.y*daylight.coeff[4].rgb+n.y*n.z*daylight.coeff[5].rgb+n.x*n.z*daylight.coeff[6].rgb);
  let d=.31539157*(3.0*n.y*n.y-1.0)*daylight.coeff[7].rgb+.54627422*(n.x*n.x-n.z*n.z)*daylight.coeff[8].rgb;
  return max(vec3f(.015),a+b+c+d);
}
fn reflectedEnvironment(pigment:vec3f,n:vec3f,v:vec3f,roughness:f32,ao:f32)->vec3f {
  let nv=clamp(abs(dot(n,v)),.018,1.0);
  let probeN=probeDirection(n);
  let reflection=probeDirection(reflect(-v,n));
  let dfg=textureSampleLevel(environmentDFG,leafSampler,vec2f(nv,roughness),0.0).rg;
  let radiance=textureSampleLevel(environmentCube,leafSampler,reflection,roughness*f32(textureNumLevels(environmentCube)-1u)).rgb;
  let occ=clamp(pow(nv+ao,exp2(-16.0*roughness-1.0))-1.0+ao,0.0,1.0)*mix(.67,1.0,ao);
  let specular=radiance*(.035*dfg.x+dfg.y)*occ;
  return pigment*irradianceOverPi(probeN)*(.965*ao)+specular;
}
fn probeHorizon(view:vec3f)->vec3f {
  let direction=normalize(vec3f(view.x,.021*max(.001,length(view.xz)),view.z)+vec3f(0,0,.00001));
  return textureSampleLevel(environmentCube,leafSampler,probeDirection(direction),0.0).rgb;
}
fn daylightSky(dir:vec3f)->vec3f {
  // Below the horizon the visible sky converges to the same aerial light as
  // the terrain, while reflections still see diffuse ground in that hemisphere.
  let sky=textureSampleLevel(environmentCube,leafSampler,probeDirection(dir),0.0).rgb;
  let horizon=probeHorizon(dir);
  let solar=1.0-dot(dir,frame.sun.xyz);
  let edge=clamp(fwidth(solar),.0000002,.000020);
  let disc=1.0-smoothstep(.00001083-edge*.5,.00001083+edge*.5,solar);
  return mix(horizon,sky,smoothstep(.0,.043,dir.y))+vec3f(32000.0,28800.0,24600.0)*disc;
}
fn aerialPerspective(color:vec3f,delta:vec3f)->vec3f {
  let distanceM=length(delta);
  if(distanceM<85.0){return color;}
  let distance=max(0.0,distanceM-85.0);
  let opticalDepth=distance*.00052+distance*distance*.0000096;
  let air=probeHorizon(delta);
  return mix(air,color,exp(-opticalDepth));
}
`;
