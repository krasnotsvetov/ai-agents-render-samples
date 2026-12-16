import {makeFrame,finishes} from './eyewear.js'
import {makeCollars} from './collars.js'
import {makeStyling} from './styling.js'
import {makeRecording} from './recording.js'
import {makeMips} from './filter.js'
import {makeHall} from './hall.js'
import {makeRoom} from './radiance.js'
import {post,meter,lens as lensShader} from './post.js'
import {topology} from './topology.js'
import {relief} from './relief.js'
import {objectShader} from './optics.js'
import {hairShader} from './hair.js'
import {skinShader} from './skin.js'
import {clay} from './clay.js'

const {sin,cos,tan,PI}=Math
const reserved=new Float32Array(16)
function modeDefaultLight(mode){return mode===0?.85:-1}
// Column-major neck rotation, padded for WGSL. The lab can still turn
// or invert the actor independently of the recorded pose.
function headPose(sample,motion){
 const [pitch,yaw,roll]=sample
 const x=cos(pitch),p=sin(pitch),y=cos(yaw),q=sin(yaw),z=cos(roll),r=sin(roll)
 const rotation=[z*y,r*y,-q,0, z*q*p-r*x,r*q*p+z*x,y*p,0, z*q*x+r*p,r*q*x-z*p,y*x,0]
 const rotate=([a,b,c])=>[0,1,2].map(i=>rotation[i]*a+rotation[i+4]*b+rotation[i+8]*c)
 const inverse=([a,b,c])=>[0,4,8].map(i=>rotation[i]*a+rotation[i+1]*b+rotation[i+2]*c)
 const u=motion?.yaw||0,v=motion?.roll||0
 const lab=([a,b,c])=>{
  const side=cos(u)*a+sin(u)*c
  return [cos(v)*side-sin(v)*b,sin(v)*side+cos(v)*b,cos(u)*c-sin(u)*a]
 }
 const unlab=([a,b,c])=>{
  const side=cos(v)*a+sin(v)*b
  return [cos(u)*side-sin(u)*c,cos(v)*b-sin(v)*a,cos(u)*c+sin(u)*side]
 }
 const pivot=[0,-74,-8]
 const offset=lab(rotate(pivot).map((a,i)=>pivot[i]-a))
 const shift=offset.map((a,i)=>a+(motion?.shift?.[i]??0))
 const follow=at=>lab(rotate(unlab(at))).map((a,i)=>a+offset[i])
 return {rotation,pivot,shift,follow,inverse,inHead:v=>inverse(unlab(v))}
}
// Recover angular velocity in the skull frame from the time-coded
// Euler curves. A seek never creates an impulse from the previous pose.
function headMotion(index,recording,head,input,playing){
 const {timestamps,count}=recording.meta
 const h=timestamps[count-1]/(count-1)
 const pose=i=>recording.gesture((i+count-1)%(count-1))
 const velocity=i=>{
  const [pitch,yaw]=pose(i)
  const a=pose(i-1),b=pose(i+1)
  const [p,q,r]=[0,1,2].map(j=>(b[j]-a[j])/(2*h))
  return [p-r*sin(yaw),q*cos(pitch)+r*cos(yaw)*sin(pitch),-q*sin(pitch)+r*cos(yaw)*cos(pitch)]
 }
 const lab=head.inverse(input.omega)
 const rate=playing?velocity(index):[0,0,0]
 const before=playing?velocity(index-1):rate,after=playing?velocity(index+1):rate
 const omega=lab.map((v,i)=>v+rate[i])
 const alpha=head.inverse(input.alpha).map((v,i)=>{
  const j=(i+1)%3,k=(i+2)%3
  return v+(after[i]-before[i])/(2*h)+lab[j]*rate[k]-lab[k]*rate[j]
 })
 const [x,y,z]=input.gravity
 const gravity=head.inverse([x,y-9810,z])
 gravity[1]+=9810
 return {...input,omega,alpha,gravity,wind:head.inverse(input.wind),linear:head.inverse(input.linear)}
}
function camera(width,height,params,face,gaze,head,gesture){
 const {at=[.7,-73,94],yaw=.38,tilt=-.039,distance=415,fov=9.34,light=modeDefaultLight(params.mode),
   amount=1,mode=1,lod=3,oil=1,sweat=.29}=params
 const toward=params.pose?.[3]??[sin(yaw)*cos(tilt),sin(tilt),cos(yaw)*cos(tilt)]
 const right=params.pose?.[1]??[cos(yaw),0,-sin(yaw)]
 const up=params.pose?.[2]??[-sin(yaw)*sin(tilt),cos(tilt),-cos(yaw)*sin(tilt)]
 // Hold a fixed portrait, but keep a moving landmark inside a macro view.
 const lock=1-Math.max(0,Math.min(1,(fov-8)/9))
 const target=lock?head.follow(at):at
 const eye=params.pose?.[0]??at.map((a,i)=>a+(target[i]-a)*lock+toward[i]*distance)
 const direct=mode===0?[light,.39,.66]:right.map((r,i)=>light*r+(mode?.278:.857)*up[i]+(mode?.474:1.04)*toward[i])
 const size=Math.hypot(...direct),zoom=1/tan(PI*fov/360)
 const {localYaw=-.878,localHeight=174,localDistance=657,power=.085,radius=101,gi=1,key=1,sky=1,soft=.396}=params
 const anchor={at:[0,0,0],yaw:0}
 const [x,y,z,turn]=params.hall??(face.id===1?[2.57,1.56,-2.61,-1.23]:[-.84,1.69,-1.29,-2.86])
 const scale=face.mount[5],c=cos(turn)*scale,s=sin(turn)*scale
 const mount=[c,0,-s,0, 0,scale,0,0, s,0,c,0, x,y,z,1]
 const centre=[0,-15,21]
 const angle=localYaw+anchor.yaw
 const pos=[sin(angle)*localDistance+anchor.at[0],localHeight+anchor.at[1],cos(angle)*localDistance+54+anchor.at[2]]
 const color=params.lampColor??[1.144,.841,.647]
 // Keep both lights stationary while the model moves in the room.
 const {inHead,shift}=head
 const values=new Float32Array([...eye,1,...right,params.shiftY??0,...up,params.shaved?1:0,...toward,params.shiftX??0,
  zoom*height/width,zoom,3,65000/(65000-3),
  ...inHead(direct).map(x=>x/size),light,amount,mode,oil,sweat,
  face.span,face.lipHalf,lod,zoom*height/(2*distance),...inHead(pos.map((v,i)=>v-shift[i])),radius,...color,power,gi,key,sky,soft,...centre,220,
  distance,params.studio?0:1,params.sun??1,params.blur??1,params.contact??1,params.texture??1,face.id,params.debugSkin??0,...gaze,
  cos(params.motion?.yaw||0),sin(params.motion?.yaw||0),cos(params.motion?.roll||0),sin(params.motion?.roll||0),
  ...shift,params.guides?1:0,
  ...mount,...reserved,params.fabricView??0,params.relief??1,0,0,...new Float32Array(28),
  ...head.rotation,...head.pivot,face.id===1?28:0,gesture[8],gesture[9],gesture[6],gesture[7],
  gesture[11],gesture[12],gesture[28]??0,0,
  ...finishes[params.filter??'smoke'],params.glasses&&!params.bare?params.tint??0:0])
 return values
}

export async function makePortrait(device,load,format='rgba8unorm',initial={}){
 const info=await load('avatar.json','json')
 const face={...info.surface,id:info.id,mount:info.mount}
 const B=GPUBufferUsage,U=GPUTextureUsage
 const owned=[]
 const samples=4
 function buffer(label,usage,size,src){
  const b=device.createBuffer({label,size,usage:usage|B.COPY_DST})
  if(src)device.queue.writeBuffer(b,0,src)
  owned.push(b)
  return b
 }
 function texture(label,w,h,format,usage,filtered=false,layers=1){
  const mipLevelCount=filtered?1+Math.floor(Math.log2(Math.max(w,h))):1
  const t=device.createTexture({label,size:[w,h,layers],format,usage,mipLevelCount})
  owned.push(t)
  return t
 }
 async function module(label,code){
  const m=device.createShaderModule({label,code})
  const result=await m.getCompilationInfo()
  const errors=result.messages.filter(x=>x.type==='error')
  if(errors.length)throw Error(label+' '+errors.map(x=>x.lineNum+':'+x.linePos+' '+x.message).join('\n'))
  return m
 }
 function group(pipeline,entries){
  return device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:entries.map(([binding,r])=>({binding,resource:r instanceof GPUBuffer?{buffer:r}:r}))})
 }
 const [base,edges,faces,atlas]=await Promise.all(['vertices.bin','edges.bin','faces.bin','lip.rgba'].map(n=>load(n)))
 for(const [name,data] of Object.entries({'vertices.bin':base,'edges.bin':edges,'faces.bin':faces,'lip.rgba':atlas})){
  if(data.byteLength!==info.files[name])throw Error('Missing data for '+name)
 }
 const source=buffer('Original surface',B.COPY_SRC,base.byteLength,base)
 const edge=buffer('Unique edges',B.STORAGE,edges.byteLength,edges)
 const tri=buffer('Directed adjacency',B.STORAGE,faces.byteLength,faces)
 const cam=buffer('Lens and light',B.UNIFORM,640)
 const capacity=680000
 const surface=buffer('GPU vertices',B.STORAGE|B.COPY_SRC,capacity*80)
 const spans=buffer('Shared samples',B.STORAGE|B.COPY_SRC,face.edges*8)
 const index=buffer('GPU triangles',B.INDEX|B.STORAGE|B.COPY_SRC,capacity*6*4)
 const indirect=buffer('GPU draw count',B.STORAGE|B.INDIRECT|B.COPY_SRC,64)
 const sizes=buffer('Dispatch bounds',B.STORAGE,64)
 const change=buffer('Signed relief',B.STORAGE,capacity*16)
 const area=buffer('Normal sums',B.STORAGE,capacity*16)
 const check=buffer('Validation',B.STORAGE|B.COPY_SRC,16)
 const read=buffer('Counters',B.MAP_READ,104)
 const mips=await makeMips({module,device,group})
 const lip=texture('Lip height',1024,512,'rgba8unorm',U.COPY_DST|U.TEXTURE_BINDING|U.RENDER_ATTACHMENT,true)
 device.queue.writeTexture({texture:lip},atlas,{bytesPerRow:4096},[1024,512])
 mips(lip)
 const linear=device.createSampler({minFilter:'linear',magFilter:'linear',mipmapFilter:'linear'})
 const [t,r,c]=await Promise.all([module('Shared topology',topology),module('Microgeometry',relief),module('Clay',clay)])
 const top=[cam,surface,edge,spans,tri,index,indirect]
 const skin=[cam,surface,index,sizes,change,area,lip.createView(),linear,check]
 async function compute(module,entryPoint,resources,slots){
  const pipeline=await device.createComputePipelineAsync({label:entryPoint,layout:'auto',compute:{module,entryPoint}})
  const bind=group(pipeline,slots.map(i=>[i,resources[i]]))
  return (pass,n,offset=0)=>{
   pass.setPipeline(pipeline);pass.setBindGroup(0,bind)
   if(n)pass.dispatchWorkgroups(n)
   else pass.dispatchWorkgroupsIndirect(indirect,offset)
  }
 }
 const [split,fill,finish,displace,integrate,normals]=await Promise.all([
  compute(t,'edges',top,[0,1,2,3,6]),compute(t,'triangles',top,[1,2,3,4,5,6]),compute(t,'finish',top,[2,4,5,6]),
  compute(r,'displace',skin,[0,1,3,4,6,7,8]),compute(r,'integrate',skin,[1,2,3,4,5,8]),compute(r,'normals',skin,[1,3,5])])
 const clayPipeline=await device.createRenderPipelineAsync({label:'Untextured surface',layout:'auto',
   vertex:{module:c,entryPoint:'vert'},fragment:{module:c,entryPoint:'frag',targets:[{format}]},
   multisample:{count:samples},primitive:{cullMode:'back'},depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'}})
 const gray=group(clayPipeline,[[0,cam],[1,surface]])
 const lines=await device.createRenderPipelineAsync({label:'Live triangles',layout:'auto',
  vertex:{module:c,entryPoint:'lines'},fragment:{module:c,entryPoint:'wire',targets:[{format}]},
  multisample:{count:samples},primitive:{cullMode:'back'},depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'}})
 const wire=group(lines,[[0,cam],[1,surface],[2,index]])
 const [skinModule,dyeImg,cutisImg,earImg]=await Promise.all([module('Living skin',skinShader),
   load('skin.png','image'),load('cutis.png','image'),load('ear.png','image')])
 function field(source,name,storage){
  const sheets=Array.isArray(source)?source:[source]
  const {width:w,height:h}=sheets[0]
  const t=texture(name,w,h,storage,U.COPY_DST|U.TEXTURE_BINDING|U.RENDER_ATTACHMENT,true,sheets.length)
  for(const [layer,image] of sheets.entries()){
   if(image.width!==w||image.height!==h)throw Error('Texture dimensions do not match • '+name)
   const target={texture:t,origin:[0,0,layer]}
   if(image.data)device.queue.writeTexture(target,image.data,{bytesPerRow:w*4},[w,h])
   else{
    device.queue.copyExternalImageToTexture({source:image},{...target,premultipliedAlpha:false},[w,h])
    image.close()
   }
  }
  mips(t)
  return t.createView()
 }
 const pigment=field(dyeImg,'Pigment','rgba8unorm-srgb'),cutis=field(cutisImg,'Skin slopes / roughness','rgba8unorm')
 const ear=field(earImg,'Ear pigment','rgba8unorm-srgb')
 const tiled=device.createSampler({addressModeU:'repeat',addressModeV:'repeat',minFilter:'linear',magFilter:'linear',mipmapFilter:'linear',maxAnisotropy:4})
 const shade=texture('Key shadow',2048,2048,'depth32float',U.RENDER_ATTACHMENT|U.TEXTURE_BINDING)
 const depthView=shade.createView()
 const comparison=device.createSampler({compare:'less-equal',minFilter:'linear',magFilter:'linear'})
 const hall=await makeHall({device,cam,buffer,module,group,field,load,linear,comparison,texture,owned,mips,samples})
 const room=await makeRoom({buffer,cam,compute,module,hall,linear})
 const localMap=texture('Local lamp shadow',1536,1536,'depth32float',U.RENDER_ATTACHMENT|U.TEXTURE_BINDING)
 const localView=localMap.createView()
 // Lenses partially occlude each light. Keep their depths separate
 // from solid frames so the lens dye can change without a redraw.
 const lensDepth=texture('Tinted lens shadows',512,512,'depth32float',U.RENDER_ATTACHMENT|U.TEXTURE_BINDING,false,2)
 const lensViews=[0,1].map(baseArrayLayer=>lensDepth.createView({dimension:'2d',baseArrayLayer,arrayLayerCount:1}))
 const tintMap=[25,lensDepth.createView({dimension:'2d-array'})]
 const lighting=[[10,depthView],[11,comparison],[12,room.sh],[13,localView],[14,hall.lightView]]
 async function pipeline(shader,label,depth=false,buffers=[],options={}){
  return device.createRenderPipelineAsync({label,layout:'auto',
   vertex:{module:shader,entryPoint:depth===3?'sunCast':depth===2?'localCast':depth?'depth':'vert',buffers},
   fragment:depth?undefined:{module:shader,entryPoint:options.lens?'transmit':'frag',targets:options.skin?[{format:'rgba16float'},{format:'rgba16float'}]:[{format:'rgba16float',blend:options.blend}]},
   multisample:{count:depth?1:samples,alphaToCoverageEnabled:!!options.coverage},
   primitive:{cullMode:options.twoSided?'none':'back'},
   depthStencil:{format:depth?'depth32float':'depth24plus',depthWriteEnabled:!options.lens,depthCompare:'less'}})
 }
 const [skinPipeline,shadowPipeline,localPipeline,solarPipeline]=await Promise.all([pipeline(skinModule,'Facial BRDF',false,[],{skin:true}),
   pipeline(skinModule,'Displaced skin shadow',true),pipeline(skinModule,'Local facial shadows',2),pipeline(skinModule,'Solar facial shadows',3)])
 const skinBase=[[0,cam],[1,surface]]
 const tone=group(skinPipeline,[...skinBase,[2,pigment],[3,cutis],[4,lip.createView()],[5,linear],[6,tiled],[7,ear],...lighting,...hall.reflection,tintMap])
 const shadeGroup=group(shadowPipeline,skinBase),lampGroup=group(localPipeline,skinBase)
 const solarGroup=group(solarPipeline,skinBase)
 const faceDraw=(pass,pipe,group)=>{
  pass.setPipeline(pipe);pass.setBindGroup(0,group)
  pass.setIndexBuffer(index,'uint32')
  pass.drawIndexedIndirect(indirect,0)
 }
 const [objects,filaments,partBytes,partIndices,fibreBytes,linkBytes,irisImage]=await Promise.all([
  module('Clothing and eyes',objectShader),module('Fibre scattering',hairShader),
  load('parts.bin'),load('parts.idx'),load('strands.bin'),load('links.bin'),load('iris.png','image')])
 const iris=field(irisImage,'Iris pigment','rgba8unorm-srgb')
 const people=await makeCollars({device,module,mips,field,load,cam,group,tiled,hall,comparison,localView,samples,actor:face.id,initial})
 const packed=(name,usage,data)=>buffer(name,usage,data.byteLength,data)
 const parts=packed('Costume and face details',B.VERTEX|B.STORAGE,partBytes),partIndex=packed('Detail triangles',B.INDEX,partIndices)
 const collection=new Map()
 function getFrame(variant){
  if(!variant)return null
  if(collection.has(variant))return collection.get(variant)
  if(variant<4){
   const item=info.parts.find(a=>a.kind===7&&a.variant===variant)
   if(!item)return null
   collection.set(variant,{vertices:parts,indices:partIndex,first:item.first,count:item.count})
  }else{
   const {vertices,triangles,first,count}=makeFrame(face.id===1?'maeve':'leon',variant)
   collection.set(variant,{vertices:packed('Frames',B.VERTEX,vertices),indices:packed('Rims and lenses',B.INDEX,triangles),
     first,count,custom:true})
  }
  return collection.get(variant)
 }
 const fibres=packed('Hair centrelines',B.STORAGE,fibreBytes),links=packed('Fibre adjacency',B.STORAGE,linkBytes)
 const layout=[{arrayStride:48,attributes:[{shaderLocation:0,offset:0,format:'float32x3'},
  {shaderLocation:1,offset:12,format:'float32x3'},{shaderLocation:2,offset:24,format:'float32x2'},
  {shaderLocation:3,offset:32,format:'float32x4'}]}]
 const [opaque,solidShade,glass,locks,lockShade,solidBulb,lockBulb,solidSolar,lockSolar]=await Promise.all([
   pipeline(objects,'Accessories',false,layout,{twoSided:true,blend:{
    color:{srcFactor:'one',dstFactor:'one-minus-src-alpha'},alpha:{srcFactor:'one',dstFactor:'one-minus-src-alpha'}}}),pipeline(objects,'Accessory depth',true,layout,{twoSided:true}),
   pipeline(objects,'Glasses',false,layout,{lens:true}),pipeline(filaments,'Hair',false,[],{twoSided:true,coverage:true}),
   pipeline(filaments,'Hair depth',true,[],{twoSided:true}),
   pipeline(objects,'Local solid shadow',2,layout,{twoSided:true}),pipeline(filaments,'Local fibre shadows',2,[],{twoSided:true}),
   pipeline(objects,'Room accessory shadows',3,layout,{twoSided:true}),pipeline(filaments,'Room fibre shadows',3,[],{twoSided:true})])
 const linkage=buffer('Hair tie',B.STORAGE,16)
 const objInputs=[[0,cam],[1,iris],[2,linear],[3,linkage],...lighting,...hall.reflection,tintMap]
 const strandInputs=[[0,cam],[1,fibres],[2,links]]
 const opaqueGroup=group(opaque,objInputs),partShade=group(solidShade,[[0,cam],[3,linkage]])
 const hairGroup=group(locks,[...strandInputs,...lighting]),hairDepthGroup=group(lockShade,strandInputs)
 const solidBulbGroup=group(solidBulb,[[0,cam],[3,linkage]]),lockBulbGroup=group(lockBulb,strandInputs)
 const solidSun=group(solidSolar,[[0,cam],[3,linkage]])
 const solarLocks=group(lockSolar,strandInputs)
 function bindHair(joints,adjacency){
  const base=[[0,cam],[1,joints],[2,adjacency]]
  const sets=[group(locks,[...base,...lighting]),group(lockShade,base),group(lockBulb,base),group(lockSolar,base)]
  return (pass,shadow,draw)=>{
   pass.setBindGroup(0,sets[shadow])
   for(const a of draw)if(!shadow||a.kind===0)pass.draw(6,a.count,0,a.first)
  }
 }
 const style=await makeStyling({device,load,module,group,surface,face,bindHair,linkage,initial})
 let recording,loading
 async function prepareRecording(){
  if(!loading)loading=makeRecording({device,module,group,load,surface,parts,fibres,anchors:style.anchors})
   .catch(err=>{loading=null;throw err})
  recording=await loading
  return recording.meta
 }
 function detail(pass,params,shadow=0){
  if(params.bare)return
  const visible=a=>{
   if(a.slot==='hair')return params.hair!==false&&(a.variant==='all'||a.variant===style.current.hair)
   if(a.slot==='glasses')return a.variant===Number(params.glasses||0)
   if(a.slot==='earrings')return a.variant===Number(params.earrings||0)
   return true
  }
  pass.setVertexBuffer(0,parts)
  pass.setIndexBuffer(partIndex,'uint32')
  pass.setPipeline([opaque,solidShade,solidBulb,solidSolar][shadow]);pass.setBindGroup(0,[opaqueGroup,partShade,solidBulbGroup,solidSun][shadow])
  for(const a of info.parts){
   if(!visible(a)||a.kind===7||shadow&&a.kind===1)continue
   pass.drawIndexed(a.count,1,a.first)
  }
  const frame=getFrame(params.glasses)
  if(frame?.custom){
   pass.setVertexBuffer(0,frame.vertices)
   pass.setIndexBuffer(frame.indices,'uint32')
   pass.drawIndexed(frame.first)
  }
  pass.setPipeline([locks,lockShade,lockBulb,lockSolar][shadow]);pass.setBindGroup(0,[hairGroup,hairDepthGroup,lockBulbGroup,solarLocks][shadow])
  for(const a of info.hair){
   if((a.kind!==3&&a.kind!==4)||shadow)continue
   pass.draw(6,a.count,0,a.first)
  }
  style.render(pass,params,shadow)
 }
 function castLens(encoder,lenses,light){
  if(!lenses)return
  const pass=encoder.beginRenderPass({label:'Lens occlusion',colorAttachments:[],
   depthStencilAttachment:{view:lensViews[light],depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'store'}})
  pass.setPipeline(light?solidBulb:solidShade)
  pass.setBindGroup(0,light?solidBulbGroup:partShade)
  pass.setVertexBuffer(0,lenses.vertices)
  pass.setIndexBuffer(lenses.indices,'uint32')
  pass.drawIndexed(lenses.count,1,lenses.first)
  pass.end()
 }
 const exposure=buffer('Lens exposure',B.STORAGE,16)
 const meterModule=await module('North Hall exposure meter',meter)
 const reading=await device.createComputePipelineAsync({label:'Exposure',layout:'auto',compute:{module:meterModule,entryPoint:'readScene'}})
 let meterInput
 const postModule=await module('Subsurface light',post)
 const overlay={color:{srcFactor:'one',dstFactor:'one-minus-src-alpha'},alpha:{srcFactor:'zero',dstFactor:'one-minus-src-alpha'}}
 const blur=(entryPoint,target,count)=>device.createRenderPipelineAsync({
  label:'Diffuse scattering '+entryPoint,layout:'auto',vertex:{module:postModule,entryPoint:'quad'},
  fragment:{module:postModule,entryPoint,targets:[{format:target,blend:entryPoint==='passY'?overlay:undefined}]},multisample:{count},
  depthStencil:entryPoint==='passY'?{format:'depth24plus',depthWriteEnabled:false,depthCompare:'always'}:undefined})
 const [xBlur,yBlur]=await Promise.all([blur('passX','rgba16float',1),blur('passY','rgba16float',samples)])
 const lensModule=await module('Lens and contact shadows',lensShader)
 const shot=(entryPoint,dst)=>device.createRenderPipelineAsync({
  label:entryPoint,layout:'auto',vertex:{module:lensModule,entryPoint:'quad'},
  fragment:{module:lensModule,entryPoint,targets:[{format:dst}]}})
 const [gather,print]=await Promise.all([shot('contact','rgba16float'),shot('printFrame',format)])
 let hdr,fieldImage,gatherGroup,printGroup,lensGroup
 const targets=[]
 function resize(w,h){
  for(const image of targets)image.destroy()
  targets.length=0
  function screen(label,format,count=1,size=[w,h]){
   const image=device.createTexture({label,size,sampleCount:count,format,usage:U.RENDER_ATTACHMENT|U.TEXTURE_BINDING})
   targets.push(image)
   return image.createView()
  }
  color=screen('Covered samples',format,samples)
  diffuse=screen('Tissue irradiance','rgba16float')
  specular=screen('Surface reflections','rgba16float',samples)
  const temp=screen('Horizontal tissue diffusion','rgba16float')
  lensGroup=group(glass,[[0,cam],[2,linear],[3,linkage],[10,depthView],[11,comparison],[13,localView],...hall.reflection,[24,diffuse]])
  const base=[[0,cam],[3,linear]]
  xGroup=group(xBlur,[...base,[1,diffuse]])
  hdr=hall.resize(w,h,targets)
  z=hall.depth
  fieldImage=screen('Contact, depth and window bloom','rgba16float',1,[Math.ceil(w/2),Math.ceil(h/2)])
  const lensInputs=[[0,cam],[1,hdr],[2,linear],[4,z]]
  meterInput=group(reading,[...lensInputs,[3,exposure]])
  gatherGroup=group(gather,lensInputs)
  printGroup=group(print,[...lensInputs,[3,exposure],[5,fieldImage]])
  yGroup=group(yBlur,[...base,[1,temp],[2,specular]])
  across=temp
  skinTargets=[
   {view:screen('Multisampled tissue','rgba16float',samples),resolveTarget:diffuse,clearValue:[0,0,0,0],loadOp:'clear',storeOp:'discard'},
   {view:specular,clearValue:[0,0,0,0],loadOp:'clear',storeOp:'store'}]
  extent=w+'x'+h
 }
 let extent='',color,diffuse,specular,across,skinTargets,xGroup,yGroup
 const cmd=new Uint32Array([3*face.faces,1,0,0,0,face.count,0,face.count,0,1,1,0,0,1,1,0])
 let z=null,previous='',sourceKey='',lampKey='',bounceKey=''
 function draw(out,params={},stats=false){
  const {width:w,height:h}=out
  if(extent!==w+'x'+h)resize(w,h)
  if(style.clean||params.beardLength===0)params={...params,shaved:true}
  const live=Number.isInteger(params.frame)&&params.frame>=0
  if(live&&!recording)throw Error('The expression track is still loading')
  const gesture=live?recording.gesture(params.frame):reserved
  const head=headPose(gesture,params.motion)
  const lens=camera(w,h,params,face,live?recording.gaze(params.frame):face.id===1?[.19,-.756,-.19,-.564]:[.19,.122,-.19,.456],head,gesture)
  const attention=params.attention??.81
  const turn=Math.min(.59,Math.max(-.59,params.yaw??0))
  const tilt=Math.min(.37,Math.max(-.37,params.tilt??0))
  for(const i of [56,58]){
   lens[i]+=attention*9.74*sin(turn)
   lens[i+1]+=attention*8.435*sin(tilt)
  }
  lens[102]=people.dye
  if(recording)lens.set(recording.aperture(live?params.frame:0),104)
  device.queue.writeBuffer(cam,0,lens)
  const encoder=device.createCommandEncoder()
  const roi=lens[31]>2.65?[...lens.slice(0,18),...lens.slice(60,67)]:[]
  const key=[...roi,lens[24],lens[30],lens[31],lens[53],live?-1-params.frame:0,style.revision].join(':')
  const rebuild=key!==previous
  if(rebuild){
   previous=key
   device.queue.writeBuffer(indirect,0,cmd)
   encoder.clearBuffer(area)
   encoder.clearBuffer(check)
   encoder.copyBufferToBuffer(source,0,surface,0,source.size)
   if(live)recording.apply(encoder,params.frame)
   else if(recording)recording.apply(encoder,0)
  }
  people.select(encoder,lens,params)
  if(live&&params.motion?.steps){
   params={...params,motion:headMotion(params.frame,recording,head,params.motion,params.playing)}
  }
  style.prepare(encoder,params,rebuild)
  if(rebuild){
   const top=encoder.beginComputePass({label:'Local subdivision'})
   split(top,Math.ceil(face.edges/128))
   fill(top,Math.ceil(face.faces/64))
   finish(top,1)
   top.end()
   encoder.copyBufferToBuffer(indirect,0,sizes,0,64)
   const geo=encoder.beginComputePass({label:'Height and normals'})
   displace(geo,0,32);integrate(geo,0,48);normals(geo,0,32)
   geo.end()
  }
  const colored=params.mode===0
  const lenses=colored&&!params.bare&&getFrame(params.glasses)
  if(colored){
   // Only the light or a caster can invalidate a shadow. Turning the
   // inspection camera leaves every static light map in place.
   const sceneKey=[...lens.slice(68,84),params.frame,style.revision,people.revision,params.earrings,params.glasses,params.hair,params.bare,params.shaved,params.hairLength,params.beardLength,params.motion?.time,params.motion?.roll].join('/')
   const closeKey=[key,sceneKey,...lens.slice(60,67)].join('/')
   const giKey=[face.id,...lens.slice(68,84),...lens.slice(20,24),...lens.slice(32,44),lens[49],lens[50]].join('/')
   if(bounceKey!==giKey){room.update(encoder);bounceKey=giKey}
   const source=[closeKey,...lens.slice(20,23),...lens.slice(44,48)].join('/')
   const lamp=[closeKey,...lens.slice(32,35),...lens.slice(44,48)].join('/')
   if(source!==sourceKey){
    sourceKey=source
    const shadow=encoder.beginRenderPass({label:'Displaced shadow',colorAttachments:[],
    depthStencilAttachment:{view:depthView,depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'store'}})
    faceDraw(shadow,shadowPipeline,shadeGroup)
    detail(shadow,params,1)
    shadow.end()
    castLens(encoder,lenses,0)
   }
   if(lens[39]>.0001&&lamp!==lampKey){
    lampKey=lamp
    const local=encoder.beginRenderPass({label:'Local shadow',colorAttachments:[],
     depthStencilAttachment:{view:localView,depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'store'}})
    faceDraw(local,localPipeline,lampGroup)
    detail(local,params,2)
    if(lens[47]>500||lens[54])people.draw(local,lens,2)
    local.end()
    castLens(encoder,lenses,1)
   }
   hall.paint(encoder,pass=>{
    faceDraw(pass,solarPipeline,solarGroup)
    detail(pass,params,3)
    people.draw(pass,lens,3)
   },sceneKey,pass=>people.draw(pass,lens,0))
  }
  const depthPass={view:z,depthLoadOp:colored?'load':'clear',depthClearValue:1,depthStoreOp:'store'}
  if(colored){
   const skinPass=encoder.beginRenderPass({label:'Skin layers',colorAttachments:skinTargets,depthStencilAttachment:depthPass})
   faceDraw(skinPass,skinPipeline,tone)
   skinPass.end()
   const horizontal=encoder.beginRenderPass({label:'Tissue X',colorAttachments:[
    {view:across,loadOp:'clear',storeOp:'store'}]})
   horizontal.setPipeline(xBlur);horizontal.setBindGroup(0,xGroup);horizontal.draw(3)
   horizontal.end()
  }
  const screen=out.createView()
  const pass=encoder.beginRenderPass({label:'Portrait',
   colorAttachments:[colored?{view:hall.color,resolveTarget:lenses?diffuse:hdr,loadOp:'load',storeOp:lenses?'store':'discard'}:
    {view:color,resolveTarget:screen,clearValue:[.125,.148,.176,1],loadOp:'clear',storeOp:'discard'}],
   depthStencilAttachment:colored?{view:z,depthLoadOp:'load',depthStoreOp:'store'}:depthPass})
  if(colored){
   pass.setPipeline(yBlur);pass.setBindGroup(0,yGroup);pass.draw(3)
   detail(pass,params)
  }else if(params.mode===3){
   // The draw's first four words are identical for this zero-based
   // index stream. Expand corners only for the barycentric overlay.
   pass.setPipeline(lines);pass.setBindGroup(0,wire);pass.drawIndirect(indirect,0)
  }else faceDraw(pass,clayPipeline,gray)
  pass.end()
  if(lenses){
   // Diffusion is finished. Reuse its resolved buffer for the view
   // through the lenses without retaining another full-frame texture.
   const layer=encoder.beginRenderPass({label:'Lens transmission',
    colorAttachments:[{view:hall.color,resolveTarget:hdr,loadOp:'load',storeOp:'discard'}],
    depthStencilAttachment:{view:z,depthLoadOp:'load',depthStoreOp:'store'}})
   layer.setPipeline(glass);layer.setBindGroup(0,lensGroup)
   layer.setVertexBuffer(0,lenses.vertices);layer.setIndexBuffer(lenses.indices,'uint32')
   layer.drawIndexed(lenses.count,1,lenses.first)
   layer.end()
  }
  if(colored){
   const adapt=encoder.beginComputePass({label:'Exposure at focal distance'})
   adapt.setPipeline(reading);adapt.setBindGroup(0,meterInput);adapt.dispatchWorkgroups(1);adapt.end()
   for(const [label,view,pipeline,bindings] of [
      ['Contact and halo',fieldImage,gather,gatherGroup],['North Hall print',screen,print,printGroup]]){
    const render=encoder.beginRenderPass({label,colorAttachments:[{view,loadOp:'clear',storeOp:'store'}]})
    render.setPipeline(pipeline);render.setBindGroup(0,bindings);render.draw(3)
    render.end()
   }
  }
  if(stats){
   encoder.copyBufferToBuffer(indirect,0,read,0,64)
   encoder.copyBufferToBuffer(check,0,read,64,16)
   people.stats(encoder,read)
  }
  device.queue.submit([encoder.finish()])
 }
 async function counters(){
  await read.mapAsync(GPUMapMode.READ)
  const q=new Int32Array(read.getMappedRange()).slice()
  read.unmap()
  return {fabric:people.refined?q[20]*q[21]/3:0,grid:people.refined?q[25]:0,vertices:q[5],triangles:q[0]/3,overflow:q[6],max:q[16]*1e-6,min:q[17]*1e-6,moved:q[18],inversions:q[19]}
 }
 return {draw,counters,style,prepareRecording,wear:people.wear,release(){recording?.release();people.release();style.release();for(const image of targets)image.destroy();for(const obj of owned)obj.destroy()}}
}
