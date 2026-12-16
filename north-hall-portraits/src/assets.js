// Paths are relative to the module so a project subdirectory also works.
export function locate(actor,file){
 if(!['maeve','leon'].includes(actor)||!/^[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9_-]+)*$/.test(file))throw Error('Unknown asset')
 const shared=/^(?:hall[.-]|signs\.|room\.|finishes\.|headland\.|cutis\.|loom-)/.test(file)
 const packed=/\.(?:bin|r8|idx|rgba16|rgba)$/.test(file)
 return {path:'assets/'+(shared?'hall':actor)+'/'+file+(packed?'.gzpack':''),packed}
}
export function loader(actor,signal){
 return async(file,type)=>{
  const {path,packed}=locate(actor,file)
  const url=new URL('../'+path,import.meta.url)
  // The new recording has the same layout as the earlier take.
  if(file==='take-frames.pack')url.searchParams.set('performance','2')
  const res=await fetch(url,{signal})
  if(!res.ok)throw Error('Could not load '+file+' ('+res.status+')')
  if(type==='json')return res.json()
  if(type==='image')return createImageBitmap(await res.blob(),{colorSpaceConversion:'none',premultiplyAlpha:'none'})
  const body=packed?new Response(res.body.pipeThrough(new DecompressionStream('gzip'))):res
  return new Uint8Array(await body.arrayBuffer())
 }
}
