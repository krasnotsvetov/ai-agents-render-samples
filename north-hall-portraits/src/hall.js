import {building} from './building.js'

// Room and characters share the same multisampled HDR surface and depth.
// Resolve only once, after subsurface scattering, hair and eyewear.
export async function makeHall({device,cam,buffer,module,group,field,load,linear,comparison,texture,owned,mips,samples}){
 const U=GPUTextureUsage,B=GPUBufferUsage
 const [shader,hall,geometry,idx,ink,baked,materials,sky]=await Promise.all([
  module('North Hall',building),load('hall.json','json'),load('hall.bin'),load('hall.idx'),load('signs.r8'),
  load('hall-light.bin'),load('finishes.png','image'),load('headland.png','image')])
 const [w,h,d]=hall.field.size
 const [iw,ih]=hall.atlas
 const header=new Uint32Array(baked.buffer,baked.byteOffset,8)
 const length=w*h*d*9*8
 if([0x4c484e,1,w,h,d,iw,ih].some((n,i)=>header[i]!==n)||baked.byteLength!==32+length+iw*ih*4||
  geometry.byteLength!==hall.count*64||idx.byteLength!==hall.length*4)throw Error('Invalid hall geometry')
 const vertices=buffer('North Hall surfaces',B.VERTEX,geometry.byteLength,geometry)
 const indices=buffer('Room triangle indices',B.INDEX,idx.byteLength,idx)
 const bake=device.createTexture({label:'17,100 room probes',dimension:'3d',size:[w,h,d*9],
  format:'rgba16float',usage:U.TEXTURE_BINDING|U.COPY_DST})
 owned.push(bake)
 device.queue.writeTexture({texture:bake},baked.subarray(32,32+length),{bytesPerRow:w*8,rowsPerImage:h},[w,h,d*9])
 const probes=bake.createView()
 function dataMap(label,format,width,height,bytes,n){
  const t=texture(label,width,height,format,U.TEXTURE_BINDING|U.COPY_DST|U.RENDER_ATTACHMENT,true)
  device.queue.writeTexture({texture:t},bytes,{bytesPerRow:width*n},[width,height])
  mips(t)
  return t.createView()
 }
 const signs=dataMap('Wayfinding','r8unorm',...hall.labels,ink,1)
 const energy=dataMap('Wall irradiance','rgba8unorm',iw,ih,baked.subarray(32+length),4)
 const surfaces=field(materials,'Hall finishes','rgba8unorm-srgb')
 const horizon=field(sky,'Coast','rgba8unorm-srgb')
 const chart=await load('room.rgba16')
 if(chart.byteLength!==768*1024*8)throw Error('Invalid reflection map')
 const radiance=texture('North Hall reflection probe',768,1024,'rgba16float',U.TEXTURE_BINDING|U.COPY_DST)
 device.queue.writeTexture({texture:radiance},chart,{bytesPerRow:768*8},[768,1024])
 const reflection=[[22,radiance.createView()],[23,linear]]
 const shadow=texture('Window shadows',4096,4096,'depth32float',U.RENDER_ATTACHMENT|U.TEXTURE_BINDING)
 const lightView=shadow.createView()
 const layout=[{arrayStride:64,attributes:[0,1,2,3].map(i=>({shaderLocation:i,offset:i*16,format:'float32x4'}))}]
 function pipeline(label,v,f){
  return device.createRenderPipelineAsync({label,layout:'auto',
   vertex:{module:shader,entryPoint:v,buffers:v==='skyline'?[]:layout},
   fragment:f?{module:shader,entryPoint:f,targets:[{format:'rgba16float'}]}:undefined,
   primitive:{cullMode:'none'},multisample:{count:f?samples:1},
   depthStencil:{depthWriteEnabled:v!=='skyline',depthCompare:v==='skyline'?'always':'less',format:f?'depth24plus':'depth32float'}})
 }
 const [walls,day,sea]=await Promise.all([
  pipeline('Architecture','vert','frag'),pipeline('Window mask','depth'),pipeline('Sea and sky','skyline','sky')])
 // Visibility from the tile beneath the active pair, in hall metres.

 const wallsBind=group(walls,[[0,cam],[1,surfaces],[2,linear],[3,signs],[4,energy],[6,lightView],[7,comparison],[8,probes],...reflection])
 const seaBind=group(sea,[[0,cam],[2,linear],[5,horizon]])
 let depth,color,msaa,clear=true
 function resize(w,h,targets){
  const [u,v]=[w,h]
  color=device.createTexture({label:'North Hall background',format:'rgba16float',size:[u,v],usage:U.RENDER_ATTACHMENT|U.TEXTURE_BINDING})
  msaa=device.createTexture({label:'Hall coverage',format:'rgba16float',size:[u,v],sampleCount:samples,usage:U.RENDER_ATTACHMENT})
  depth=device.createTexture({label:'Room depth',format:'depth24plus',size:[u,v],sampleCount:samples,usage:U.RENDER_ATTACHMENT|U.TEXTURE_BINDING})
  targets.push(color,depth,msaa)
  return color.createView()
 }
 function paint(encoder,cast,key,dress){ 
  if(clear!==key){
   const mask=encoder.beginRenderPass({label:'Window shadow cache',colorAttachments:[],
    depthStencilAttachment:{view:lightView,depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'store'}})
   mask.setPipeline(day);mask.setVertexBuffer(0,vertices);mask.setIndexBuffer(indices,'uint32')
   mask.drawIndexed(hall.opaqueCount)
   cast(mask)
   mask.end();clear=key
  }
  const pass=encoder.beginRenderPass({label:'North Hall',colorAttachments:[{view:msaa.createView(),loadOp:'clear',
   clearValue:[.8,.87,.94,1],storeOp:'store'}],depthStencilAttachment:{view:depth.createView(),depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'store'}})
  pass.setPipeline(sea);pass.setBindGroup(0,seaBind);pass.draw(3)
  pass.setPipeline(walls);pass.setBindGroup(0,wallsBind);pass.setVertexBuffer(0,vertices);pass.setIndexBuffer(indices,'uint32')
  pass.drawIndexed(hall.length)
  dress(pass)
  pass.end()
 }
 return {resize,paint,probes,reflection,lightView,get color(){return msaa.createView()},get depth(){return depth.createView()}}
}
