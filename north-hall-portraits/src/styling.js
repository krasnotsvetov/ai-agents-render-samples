import {unpackPiece,gpuBlock} from './pieces.js'
import {groomDynamics} from './motion.js'


export async function makeStyling({device,load,module,group,surface,face,bindHair,linkage,initial={}}){
 const B=GPUBufferUsage
 const [data,m]=await Promise.all([load('grooms.json','json'),module('Anchored fibres',groomDynamics)])
 if(data.format!==2)throw Error('This hairstyle needs newer hair data')
 const pipeline=entryPoint=>device.createComputePipelineAsync({label:entryPoint,layout:'auto',compute:{module:m,entryPoint}})
 const [groom,growth]=await Promise.all([pipeline('groom'),pipeline('growth')])
 const offsets=device.createBuffer({label:'Facial hair anchors',size:4*1024*1024,usage:B.COPY_DST|B.STORAGE})
 let hair,beard,revision=0,request=0,disposed=false
 const cache=new Map()
 async function fetchCut(slot,key){
  const item=data[slot][key]
  if(!Object.hasOwn(data[slot],key)||!item||item.count!==face.count||item.segments+item.strands!==item.points)
   throw Error('Hairstyle unavailable')
  const id=item.file
  let pending=cache.get(id)
  if(!pending){
   pending=unpackPiece(load,id,item.bytes).catch(e=>{cache.delete(id);throw e})
   if(cache.size>=4)cache.delete(cache.keys().next().value)
   cache.set(id,pending)
  }
  return {slot,key,item,bytes:await pending}
 }
 function instance({slot,key,item,bytes}){
  const facial=slot==='beard'
  const {points,strands,segments,count}=item
  const root=5*points+strands+1+Math.ceil(count/4)
  if(bytes.byteLength!==4*(root+(facial?strands:0)))throw Error('Strand counts do not match')
  const raw=gpuBlock(device,B.STORAGE,item.file,bytes)
  const objects=[raw]
  const buf=(label,size,usage=B.STORAGE)=>{
   const b=device.createBuffer({label,size,usage})
   objects.push(b)
   return b
  }
  const joints=buf('Centrelines',points*32,B.STORAGE|B.COPY_SRC),links=buf('Adjacency',segments*4)
  const velocities=buf('Fibre velocities',facial?16:64*strands)
  const config=buf('Groom control',128,B.UNIFORM|B.COPY_DST)
  const state=new Float32Array(32),ints=new Uint32Array(state.buffer)
  ints.set([points,strands,root,facial?2:0,1,0,0,count])
  const draw=bindHair(joints,links)
  const bind=group(groom,[[0,config],[1,raw],[2,joints],[3,links],[4,velocities],[5,offsets],[7,linkage]])
  const bed=group(growth,[[0,config],[1,raw],[6,surface]])
  let init=true,prior=-1,last=-1
  function move(encoder,options,rebuild){
   const {motion:a}=options
   const len=facial?options.beardLength??1:options.hairLength??1
   const reset=init||!!a?.reset||(!facial&&last!==len)
   const steps=facial?0:a?.steps??0
   const pose=options.frame??-1
   const change=reset||steps||last!==len||facial&&prior!==pose
   if(!change&&!rebuild)return
   ints.set([+reset,pose>=0?2:0,steps],4)
   state.set([len,1/120,a?.time||0,+(a?.air!==false)],8)
   state.set(a?.gravity||[0,0,0],12)
   state.set(a?.wind||[0,0,0],16)
   state.set(a?.omega||[0,0,0],20)
   state.set(a?.alpha||[0,0,0],24)
   state.set(a?.linear||[0,0,0],28)
   state[15]=item.draw.at(-1).first
   state[19]=item.draw[0].count
   state[31]=face.id===2?1:key==='knot'?3:key==='pony'?4:key==='braid'?5:0
   device.queue.writeBuffer(config,0,state)
   const pass=encoder.beginComputePass({label:facial?'Facial hair':'Head hair'})
   if(rebuild){pass.setPipeline(growth);pass.setBindGroup(0,bed);pass.dispatchWorkgroups(Math.ceil(count/128))}
   if(change){pass.setPipeline(groom);pass.setBindGroup(0,bind);pass.dispatchWorkgroups(Math.ceil(strands/64))}
   pass.end()
   last=len;init=false;prior=pose
  }
  return {key,move,draw,item,joints,release(){for(const b of objects)b.destroy()}}
 }
 async function set({hair:cut=hair?.key??data.defaults.hair,beard:trim=beard?.key??'clean'}){
  const token=++request
  const [nextCut,nextTrim]=await Promise.all([
   hair?.key===cut?null:fetchCut('hair',cut),
   trim==='clean'||beard?.key===trim?null:fetchCut('beard',trim)])
  if(token!==request||disposed)return false
  let newHair,newBeard
  try{
   if(nextCut)newHair=instance(nextCut)
   if(nextTrim)newBeard=instance(nextTrim)
  }catch(e){newHair?.release();newBeard?.release();throw e}
  if(newHair){hair?.release();hair=newHair;revision++}
  if(newBeard||trim==='clean'&&beard){beard?.release();beard=newBeard;revision++}
  return true
 }
 function prepare(encoder,params,rebuild){
  hair.move(encoder,params,rebuild)
  beard?.move(encoder,params,rebuild)
 }
 function render(pass,params,shadow){
  if(params.hair!==false)hair.draw(pass,shadow,hair.item.draw)
  if(!shadow&&!params.shaved&&beard)beard.draw(pass,shadow,beard.item.draw)
 }
 function release(){
  disposed=true
  hair?.release();beard?.release();offsets.destroy();cache.clear()
 }
 await set({...data.defaults,...initial})
 return {set,prepare,render,release,anchors:offsets,get revision(){return revision},get clean(){return !beard},
  get current(){return {hair:hair.key,beard:beard?.key||'clean'}}}
}
