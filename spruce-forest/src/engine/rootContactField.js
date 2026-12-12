// Orthographically project the same fine triangles that support the near
// tree. World X/Z is fixed even when a host transforms a tree afterwards.
export async function bakeRootContactField(device, world) {
  const size=world.hasPlanting ? (world.forest ? 2048 : 512) : 1;
  const span=world.forest ? world.extent : 6.4;
  // Keep the fragment texture slot available for the host's group-3 materials.
  const buffer=device.createBuffer({label:'Root and soil field',size:size*size*8,
    usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  if(!world.hasPlanting) return {buffer,invSpan:0};
  const texture=device.createTexture({label:'Root and soil projection',size:[size,size],
    format:'rgba16float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
  const shader=device.createShaderModule({label:'Project soil chart',code:`
    struct Chart {
      @builtin(position) clip:vec4f,
      @location(0) site:vec4f,
      @location(1) contact:f32,
    }
    @vertex fn project(@location(0) p:vec3f,@location(1) uv:vec2f,@location(2) tint:vec3f)->Chart {
      let clip=p.xz*vec2f(2.0,-2.0)*${1/span};
      // Store only the small warp relative to the nominal 2 m UV chart,
      // preserving submillimetre UV accuracy at the edges of a large stand.
      return Chart(vec4f(clip,0,1),vec4f(p.y,uv-.5*p.xz,tint.r),1.0-tint.b);
    }
    @fragment fn writeSite(i:Chart)->@location(0) vec4f {
      // All integers through 2047 are exact in binary16. Litter cover has
      // 6 bits and planted contact has 5. Decode before interpolating.
      let packed=round(clamp(i.site.w,0.0,1.0)*63.0)+64.0*round(clamp(i.contact,0.0,1.0)*31.0);
      return vec4f(i.site.xyz,packed);
    }`});
  const pipeline=await device.createRenderPipelineAsync({label:'Project near terrain once',layout:'auto',
    vertex:{module:shader,entryPoint:'project',buffers:[{arrayStride:48,attributes:[
      {shaderLocation:0,offset:0,format:'float32x3'},{shaderLocation:1,offset:24,format:'float32x2'},
      {shaderLocation:2,offset:32,format:'float32x3'}]}]},
    fragment:{module:shader,entryPoint:'writeSite',targets:[{format:'rgba16float'}]},
    primitive:{topology:'triangle-list'}});
  const encoder=device.createCommandEncoder();
  const pass=encoder.beginRenderPass({label:'Cache fine ground height and chart',colorAttachments:[{
    view:texture.createView(),loadOp:'clear',clearValue:[0,0,0,0],storeOp:'store'}]});
  const mesh=world.ground;
  pass.setPipeline(pipeline);pass.setVertexBuffer(0,mesh.vertex);pass.setIndexBuffer(mesh.index,mesh.format);
  if(mesh.parts) {
    // Refined terrain has interleaved fine and coarse ranges, then the
    // unplanted panoramic surround. Only the fine ranges carry root contact.
    for(let i=0;i<mesh.parts.length-1;i+=2) {
      const part=mesh.parts[i];pass.drawIndexed(part.count,1,part.firstIndex,0,0);
    }
  } else pass.drawIndexed(mesh.count);
  pass.end();
  encoder.copyTextureToBuffer({texture},{buffer,bytesPerRow:size*8},[size,size]);
  device.queue.submit([encoder.finish()]);texture.destroy();
  return {buffer,invSpan:1/span};
}

export const rootContactWGSL=/* wgsl */ `
@group(1) @binding(19) var<storage,read> rootContactField:array<vec2u>;
fn readRootTexel(index:u32)->vec4f {
  let value=rootContactField[index];
  return vec4f(unpack2x16float(value.x),unpack2x16float(value.y));
}

// Decode the four nearest samples before blending coverage; also interpolate
// height and UV in this footprint so all three refer to exactly the same soil.
struct RootSite {surface:vec3f,weights:vec2f}
fn rootSite(p:vec2f)->RootSite {
  let side=u32(sqrt(f32(arrayLength(&rootContactField))));
  let n=vec2u(side);
  let texel=clamp(p*vec2f(n)-.5,vec2f(0),vec2f(n)-1.001);
  let k=vec2u(texel);let f=fract(texel);
  let index=k.y*side+k.x;
  let a=readRootTexel(index);
  let b=readRootTexel(index+1u);
  let c=readRootTexel(index+side);
  let d=readRootTexel(index+side+1u);
  let packed=vec4u(vec4f(a.w,b.w,c.w,d.w));
  let w=vec4f((1.0-f.x)*(1.0-f.y),f.x*(1.0-f.y),(1.0-f.x)*f.y,f.x*f.y);
  return RootSite(mix(mix(a.xyz,b.xyz,f.x),mix(c.xyz,d.xyz,f.x),f.y),
    vec2f(dot(vec4f(packed&vec4u(63)),w)/63.0,dot(vec4f(packed>>vec4u(6)),w)/31.0));
}
fn rootPatina(i:Varying,bark:Surface)->Surface {
  if(i.mat!=0u || i.skyLight<0.0 || frame.forward.w<=0.0 || i.woodLocal.y>.32){return bark;}
  let offset=frame.eyeTime.xyz-i.world;
  let dist2=dot(offset,offset);
  if(dist2>=100.0){return bark;}
  let patchUV=i.world.xz*frame.forward.w+.5;
  if(any(patchUV<=vec2f(0)) || any(patchUV>=vec2f(1))){return bark;}
  let site=rootSite(patchUV);
  let above=i.world.y-site.surface.x;
  let deposit=site.weights.y;
  if(deposit<=.004 || above>.24){return bark;}
  let geom=normalize(i.normal);
  let upper=smoothstep(-.12,.70,geom.y);
  let breakUp=surfaceNoise(i.world*vec3f(19,5,19));
  let crest=surfaceNoise(i.world*vec3f(44,8,44)+vec3f(7,3,2));
  // Humus catches in shallow recesses, whereas an upright bark plate only
  // darkens a few millimetres. Break the accumulation along each shoulder.
  let height=.014+.086*breakUp*mix(.36,1.0,upper)+.022*crest;
  let retention=smoothstep(.00,.14,deposit)*(1.0-smoothstep(36.0,100.0,dist2));
  // Moisture wicks farther up rough basal bark than adhering soil. Keep
  // the bark ridges visible through the damp band on sheltered shoulders.
  let dampHeight=.064+.115*breakUp+.030*upper;
  let wet=retention*(1.0-smoothstep(.006,dampHeight,above))*(.50+.32*crest);
  var s=bark;
  s.albedo*=mix(vec3f(1),vec3f(.38,.44,.40),wet);
  s.rough=mix(s.rough,.71,wet*.46);
  let stain=retention*(1.0-smoothstep(.0,height+.018,above));
  if(stain<.006){return s;}
  let uv=.5*i.world.xz+site.surface.yz;
  let scan=surfaceGround(albedos,normals,properties,tileSampler,uv,
    dpdx(uv),dpdy(uv),site.weights.x,0.0,vec2f(0),vec3f(0));
  let tuft=smoothstep(.28,.61,scan.properties.b+.12*(crest-.5));
  // Short needles and crumbs remain on the damp, upward side of
  // a shallow lateral after its flanks disappear into the litter.
  let shelf=smoothstep(.28,.78,upper)*smoothstep(.18,.72,breakUp+.28*(crest-.5));
  let coat=stain*(1.0-smoothstep(.008,height+.016,above))
           *mix(.42,1.0,shelf)*mix(.58,1.0,tuft);
  s.albedo=mix(s.albedo,scan.color*mix(1.0,.76,wet),coat);
  let floorNormal=normalize(vec3f(scan.tangentNormal.x,scan.tangentNormal.z,scan.tangentNormal.y));
  s.normal=normalize(mix(bark.normal,floorNormal,coat*upper*.70));
  s.rough=mix(s.rough,scan.properties.g,coat);
  s.ao=mix(bark.ao,scan.properties.r*(1.0-deposit),stain*(.28+.58*coat));
  return s;
}
`;
