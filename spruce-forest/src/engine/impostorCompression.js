// BC7 modes 5 and 6. Mode 6 gives correlated RGBA 16 positions along one
// line. Mode 5 can store any one scalar channel on its own interpolation
// axis, which matters for transfer, alpha coverage and depth moments.
const encodeWGSL=/* wgsl */ `
@group(0) @binding(0) var source:texture_2d_array<f32>;
@group(0) @binding(1) var<storage,read_write> output:array<vec4u>;
alias Tile=array<vec4f,16>;
struct Fit { lo:vec4u,hi:vec4u, scalar:u32, error:f32 }
const weights4=array<u32,16>(0,4,9,13,17,21,26,30,34,38,43,47,51,55,60,64);
const weights2=array<u32,4>(0,21,43,64);

fn rgbMask(scalar:u32)->vec4f {
  var m=vec4f(1);
  if(scalar<4u){m[scalar]=0;}
  return m;
}
fn endpoint(value:vec4f,scalar:u32)->vec4u {
  let v=clamp(value,vec4f(0),vec4f(255));
  if(scalar==4u) {
    // All four endpoint components have to agree on their low bit.
    let even=2.0*clamp(round(.5*v),vec4f(0),vec4f(127));
    let odd=1.0+2.0*clamp(round(.5*(v-1.0)),vec4f(0),vec4f(127));
    return vec4u(select(even,odd,dot(odd-v,odd-v)<dot(even-v,even-v)));
  }
  let q=vec4u(round(v*(127.0/255.0)));
  var result=(q<<vec4u(1))|(q>>vec4u(6));
  result[scalar]=u32(round(v[scalar]));
  return result;
}
fn indices(c:vec4f,fit:Fit)->vec2u {
  let v=c-vec4f(fit.lo);let d=vec4f(fit.hi)-vec4f(fit.lo);
  let rgb=d*rgbMask(fit.scalar);
  let u=clamp(dot(rgb,v)/max(dot(rgb,rgb),.001),0.0,1.0);
  if(fit.scalar==4u){return vec2u(u32(round(15.0*u)),0u);}
  let j=fit.scalar;
  let a=clamp(v[j]*d[j]/max(.001,d[j]*d[j]),0.0,1.0);
  return vec2u(round(3.0*vec2f(u,a)));
}
fn pick(tile:ptr<function,Tile>,mean:vec4f,cov:mat4x4f,low:vec4f,high:vec4f,scalar:u32,hasEmpty:bool)->Fit {
  let mask=rgbMask(scalar);var axis=vec4f(0);var largest=-1.0;
  for(var c=0u;c<4u;c++) {
    if(mask[c]>0.0&&cov[c][c]>largest){axis=vec4f(0);axis[c]=1.0;largest=cov[c][c];}
  }
  for(var i=0u;i<3u;i++){let p=mask*(cov*axis);axis=p/max(.00001,length(p));}
  var minT=1e8;var maxT=-1e8;
  for(var i=0u;i<16u;i++){
    let t=dot((*tile)[i]-mean,axis);minT=min(minT,t);maxT=max(maxT,t);
  }
  var a=mean+minT*axis;var b=mean+maxT*axis;
  // Clear capture pixels are coverage sentinels. Reserve an exact transparent
  // black endpoint instead of introducing a positive coverage/depth halo.
  if(hasEmpty) {
    if(dot(a*mask,a*mask)<=dot(b*mask,b*mask)){a=vec4f(0);}else{b=vec4f(0);}
  }
  if(scalar<4u){a[scalar]=low[scalar];b[scalar]=high[scalar];}
  var f=Fit(endpoint(a,scalar),endpoint(b,scalar),scalar,0.0);
  for(var i=0u;i<16u;i++){
    let c=(*tile)[i];let ix=indices(c,f);
    var w=vec4u(weights4[ix.x]);
    if(scalar<4u){w=vec4u(weights2[ix.x]);w[scalar]=weights2[ix.y];}
    let decoded=(f.lo*(vec4u(64)-w)+f.hi*w+vec4u(32))>>vec4u(6);
    let diff=vec4f(decoded)-c;f.error+=dot(diff,diff);
  }
  return f;
}
fn put(words:ptr<function,array<u32,4>>,bit:ptr<function,u32>,v:u32,n:u32){
  let j=(*bit)>>5u;let s=(*bit)&31u;
  (*words)[j]|=v<<s;
  if(s+n>32u){(*words)[j+1u]|=v>>(32u-s);}
  (*bit)+=n;
}
fn pack(tile:ptr<function,Tile>,fit:Fit)->vec4u {
  var words:array<u32,4>;var bit=0u;
  var a=fit.lo;var b=fit.hi;let scalar=fit.scalar;
  let anchor=indices((*tile)[0],fit);
  let flip=anchor.x>=select(2u,8u,scalar==4u);
  if(flip){a=fit.hi;b=fit.lo;}
  if(scalar==4u){
    put(&words,&bit,64u,7u);
    for(var c=0u;c<4u;c++){put(&words,&bit,a[c]>>1u,7u);put(&words,&bit,b[c]>>1u,7u);}
    put(&words,&bit,a.x&1u,1u);put(&words,&bit,b.x&1u,1u);
    for(var i=0u;i<16u;i++){
      let k=indices((*tile)[i],fit).x;put(&words,&bit,select(k,15u-k,flip),select(4u,3u,i==0u));
    }
  } else {
    let flipScalar=anchor.y>=2u;
    let sa=select(fit.lo[scalar],fit.hi[scalar],flipScalar);
    let sb=select(fit.hi[scalar],fit.lo[scalar],flipScalar);
    put(&words,&bit,32u,6u);put(&words,&bit,(scalar+1u)%4u,2u);
    for(var c=0u;c<3u;c++) {
      let j=select(c,3u,c==scalar);put(&words,&bit,a[j]>>1u,7u);put(&words,&bit,b[j]>>1u,7u);
    }
    put(&words,&bit,sa,8u);put(&words,&bit,sb,8u);
    for(var channel=0u;channel<2u;channel++){
      for(var i=0u;i<16u;i++){
        let ix=indices((*tile)[i],fit)[channel];
        let k=select(ix,3u-ix,select(flip,flipScalar,channel==1u));
        put(&words,&bit,k,select(2u,1u,i==0u));
      }
    }
  }
  return vec4u(words[0],words[1],words[2],words[3]);
}
@compute @workgroup_size(8,8) fn compress(@builtin(global_invocation_id) id:vec3u) {
  let size=textureDimensions(source);let blocks=(size+3u)/4u;
  if(any(id.xy>=blocks)){return;}
  let stride=((blocks.x+15u)/16u)*16u;
  let dest=(id.z*blocks.y+id.y)*stride+id.x;
  var tile:Tile;var mean=vec4f(0);var low=vec4f(255);var high=vec4f(0);var hasEmpty=false;
  for(var i=0u;i<16u;i++) {
    let uv=min(id.xy*4u+vec2u(i%4u,i/4u),size-1u);
    let c=round(255.0*textureLoad(source,vec2i(uv),i32(id.z),0));
    tile[i]=c;mean+=c;low=min(low,c);high=max(high,c);hasEmpty=hasEmpty||all(c==vec4f(0));
  }
  if(all(high==vec4f(0))){output[dest]=vec4u(64,0,0,0);return;}
  mean*=.0625;
  var cov:mat4x4f;
  for(var i=0u;i<16u;i++){let d=tile[i]-mean;cov+=mat4x4f(d*d.x,d*d.y,d*d.z,d*d.w);}
  var best=pick(&tile,mean,cov,low,high,4u,hasEmpty);
  for(var j=0u;j<4u;j++) {
    if(best.error<=.5){break;}
    let f=pick(&tile,mean,cov,low,high,j,hasEmpty);
    if(f.error<best.error){best=f;}
  }
  output[dest]=pack(&tile,best);
}`;

// Source sRGB textures declare rgba8unorm in viewFormats during allocation:
// the fit/quantization runs on the stored gamma-encoded RGB and linear alpha.
// Mips were independently filtered and resolved before this conversion.
export async function compressImpostors(device,source) {
  if(!device.features.has('texture-compression-bc'))return source;
  const pipeline=await device.createComputePipelineAsync({label:'BC7 fit for multiview trees',layout:'auto',
    compute:{module:device.createShaderModule({label:'BC7 modes 5 and 6',code:encodeWGSL}),entryPoint:'compress'}});
  const result=[];
  for(const t of source) {
    const format=t.format.endsWith('srgb')?'bc7-rgba-unorm-srgb':'bc7-rgba-unorm';
    const layers=t.depthOrArrayLayers;
    const dest=device.createTexture({label:t.label+' BC7',format,size:[t.width,t.height,layers],mipLevelCount:t.mipLevelCount,
      usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING});
    const rowPitch=w=>256*Math.ceil(Math.ceil(w/4)*16/256);
    const sliceBytes=rowPitch(t.width)*Math.ceil(t.height/4);
    const budget=Math.min(8*1024*1024,device.limits.maxStorageBufferBindingSize);
    const batch=Math.min(layers,Math.max(1,Math.floor(budget/sliceBytes)));
    const scratch=device.createBuffer({label:'BC7 block rows',size:sliceBytes*batch,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
    const encoder=device.createCommandEncoder({label:'Encode tree mip chain'});
    for(let mip=0;mip<t.mipLevelCount;mip++) {
      const w=Math.max(1,t.width>>mip),h=Math.max(1,t.height>>mip);
      const bx=Math.ceil(w/4),by=Math.ceil(h/4);
      for(let layer=0;layer<layers;layer+=batch) {
        const n=Math.min(batch,layers-layer);
        const view=t.createView({format:'rgba8unorm',dimension:'2d-array',baseMipLevel:mip,mipLevelCount:1,
          baseArrayLayer:layer,arrayLayerCount:n});
        const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
          {binding:0,resource:view},{binding:1,resource:{buffer:scratch}}]});
        const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
        pass.dispatchWorkgroups(Math.ceil(bx/8),Math.ceil(by/8),n);pass.end();
        encoder.copyBufferToTexture({buffer:scratch,bytesPerRow:rowPitch(w),rowsPerImage:by},
          {texture:dest,mipLevel:mip,origin:[0,0,layer]},[bx*4,by*4,n]);
      }
    }
    device.queue.submit([encoder.finish()]);scratch.destroy();t.destroy();result.push(dest);
  }
  return result;
}
