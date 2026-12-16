// Build filtered levels once per asset on the active GPU. The sRGB texture
// views linearize colours before averaging, slope textures stay linear.
export async function makeMips({module,device,group}){
 const shader=await module('Filter texture levels',`
 @group(0) @binding(0) var source:texture_2d<f32>;
 @group(0) @binding(1) var linear:sampler;
 struct Full{@builtin(position) clip:vec4f,@location(0) uv:vec2f}
 @vertex fn vert(@builtin(vertex_index) i:u32)->Full{
  let q=vec2f(f32(i&1u)*2.,f32(i&2u));
  return Full(vec4f(q*vec2f(2.,-2.)+vec2f(-1.,1.),0.,1.),q);
 }
 @fragment fn frag(v:Full)->@location(0) vec4f{
  return textureSampleLevel(source,linear,v.uv,0.);
 }
 `)
 const linear=device.createSampler({minFilter:'linear',magFilter:'linear'})
 const pipes={}
 for(const format of ['rgba8unorm-srgb','rgba8unorm','r8unorm']){
  pipes[format]=await device.createRenderPipelineAsync({label:'Filter '+format,layout:'auto',
   vertex:{module:shader,entryPoint:'vert'},fragment:{module:shader,entryPoint:'frag',targets:[{format}]}})
 }
 return image=>{
  const pipe=pipes[image.format]
  const encoder=device.createCommandEncoder()
  for(let layer=0;layer<image.depthOrArrayLayers;layer++){
   const mip=i=>image.createView({dimension:'2d',baseArrayLayer:layer,arrayLayerCount:1,baseMipLevel:i,mipLevelCount:1})
   let input=mip(0)
  for(let i=1;i<image.mipLevelCount;i++){
   const view=mip(i)
   const pass=encoder.beginRenderPass({colorAttachments:[{view,loadOp:'clear',clearValue:[0,0,0,0],storeOp:'store'}]})
   pass.setPipeline(pipe)
   pass.setBindGroup(0,group(pipe,[[0,input],[1,linear]]))
   pass.draw(3)
   pass.end()
   input=view
  }
  }
  device.queue.submit([encoder.finish()])
 }
}
