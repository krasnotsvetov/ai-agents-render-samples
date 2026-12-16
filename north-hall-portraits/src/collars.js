import {unpackPiece,gpuBlock} from './pieces.js'
import {makeGrid} from './pattern.js'
import {weaveAtlas} from './fabric.js'
import {wardrobe} from './wardrobe.js'

export async function makeCollars({device,module,mips,field,load,cam,group,tiled,hall,comparison,localView,samples,actor,initial={}}){
 const [m,collection,texture,yarn]=await Promise.all([
  module('Pattern pieces',wardrobe),load('collars.json','json'),
  Promise.all([0,1,2].map(n=>load('loom-'+n+'.png','image'))).then(img=>field(img,'Cotton and linen','rgba8unorm-srgb')),
  weaveAtlas({module,device,group,mips})])
 const attrs=['float32x3','snorm8x4','float32x2','unorm8x4','unorm8x4','float16x4']
 const layout=[{arrayStride:40,attributes:attrs.map((format,i)=>({format,shaderLocation:i,offset:[0,12,16,24,28,32][i]}))}]
 function pipeline(label,name){
  const shaded=name==='vert'||name==='reliefVertex'
  return device.createRenderPipelineAsync({label,layout:'auto',vertex:{module:m,entryPoint:name,buffers:name==='reliefVertex'?[]:layout},
   fragment:shaded?{module:m,entryPoint:'shade',targets:[{format:'rgba16float'}]}:undefined,
   multisample:{count:shaded?samples:1},
   primitive:{cullMode:'none'},depthStencil:{format:shaded?'depth24plus':'depth32float',depthWriteEnabled:true,depthCompare:'less'}})
 }
 const [front,sun,bulb,refined]=await Promise.all([pipeline('Collar','vert'),pipeline('Sun','sunCast'),pipeline('Local','lamp'),pipeline('Yarn','reliefVertex')])
 const inputs=[[0,cam],[1,tiled],[2,hall.probes],[3,texture],[11,comparison],[13,localView],[14,hall.lightView],[24,yarn.createView({dimension:'2d-array'})],...hall.reflection]
 const main=group(front,inputs),lamp=group(bulb,[[0,cam]]),light=group(sun,[[0,cam]])
 const grid=await makeGrid({device,cam,module,group,pipeline:refined,inputs})
 const linen=['palms','petrol','sand','botanical']
 let current,request=0,revision=0,dye=0,closed=false
 const B=GPUBufferUsage
 async function wear(name){
  const token=++request
  const block=actor===2?'palms':name
  const pattern=actor===2?linen.indexOf(name):0
  if(pattern<0||!Object.hasOwn(collection,block))throw Error('Unknown collar')
  if(current?.block!==block){
   const item=collection[block]
   const bytes=await unpackPiece(load,item.file,item.bytes)
   if(closed||token!==request)return false
   const size=item.vertex*40
   if(size+item.indices*4!==bytes.length)throw Error('Incomplete collar')
   const v=gpuBlock(device,B.STORAGE|B.VERTEX,'Tailored panels',bytes.subarray(0,size))
   const i=gpuBlock(device,B.STORAGE|B.INDEX,'Cut edges',bytes.subarray(size))
   const detail=grid.attach(v,i,item)
   current?.release()
   current={v,i,block,item,detail,release(){v.destroy();i.destroy();detail.release()}}
  }
  dye=pattern;revision++
  return true
 }
 await wear(initial.outfit??(actor===1?'capri':'palms'))
 function draw(pass,lens,phase){
  const {v,i,item,detail}=current
  pass.setVertexBuffer(0,v);pass.setIndexBuffer(i,'uint32')
  if(phase===3){pass.setPipeline(sun);pass.setBindGroup(0,light)}
  else if(phase===2){pass.setPipeline(bulb);pass.setBindGroup(0,lamp)}
  else{pass.setPipeline(front);pass.setBindGroup(0,main)}
  if(!phase&&detail.enabled)detail.draw(pass)
  else pass.drawIndexed(item.indices)
 }
 return {get revision(){return revision},get dye(){return dye},get refined(){return current.detail.enabled},wear,draw,
  select:(e,lens)=>current.detail.select(e,lens),stats:(e,b)=>current.detail.stats(e,b),
  release(){closed=true;current.release();grid.release();yarn.destroy()}}
}
