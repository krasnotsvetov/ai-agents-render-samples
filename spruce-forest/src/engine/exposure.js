// One workgroup meters the resolved scene. A bounded, center-weighted log
// average adapts to deep canopy shade and produces identical exposure for
// identical views, including the first frame after a camera cut.
const shader=/* wgsl */ `
@group(0) @binding(0) var hdr:texture_2d<f32>;
@group(0) @binding(1) var<storage,read_write> exposure:array<f32>;
var<workgroup> weighted:array<vec2f,256>;
@compute @workgroup_size(256) fn meter(@builtin(local_invocation_index) lane:u32) {
  let dims=vec2f(textureDimensions(hdr));
  var sum=vec2f(0);
  for(var k=0u;k<8u;k++) {
    let i=lane+k*256u;
    let uv=(vec2f(f32(i%64u),f32(i/64u))+.5)/vec2f(64,32);
    let rgb=textureLoad(hdr,vec2i(uv*dims),0).rgb;
    let luminance=dot(rgb,vec3f(.2126,.7152,.0722));
    let offset=(uv-.5)*vec2f(1.25,1.0);
    let w=.22+.78*exp(-5.0*dot(offset,offset));
    sum+=w*vec2f(log2(clamp(luminance,.007,1.3)),1);
  }
  weighted[lane]=sum;workgroupBarrier();
  for(var stride=128u;stride>0u;stride>>=1u) {
    if(lane<stride) {weighted[lane]+=weighted[lane+stride];} workgroupBarrier();
  }
  if(lane==0u) {
    let key=exp2(weighted[0].x/weighted[0].y);
    exposure[0]=clamp(pow(.135/max(.007,key),.72),1.02,2.85);
  }
}`;
export class Exposure {
  static async create(device) {
    const self=new Exposure();
    self.device=device;
    self.buffer=device.createBuffer({label:'Exposure',size:4,usage:GPUBufferUsage.STORAGE});
    self.pipeline=await device.createComputePipelineAsync({label:'Meter scene luminance',layout:'auto',
      compute:{module:device.createShaderModule({code:shader,label:'Log-average luminance'}),entryPoint:'meter'}});
    return self;
  }
  bind(views) {
    this.groups=views.map(view=>this.device.createBindGroup({layout:this.pipeline.getBindGroupLayout(0),entries:[
      {binding:0,resource:view},{binding:1,resource:{buffer:this.buffer}}]}));
  }
  encode(encoder,index) {
    const pass=encoder.beginComputePass({label:'Meter radiance'});
    pass.setPipeline(this.pipeline);pass.setBindGroup(0,this.groups[index]);pass.dispatchWorkgroups(1);pass.end();
  }
}
