// Pieces are fetched independently and decompressed as needed.
// Keep the previous piece live until its replacement has finished uploading.
export async function unpackPiece(load,file,bytes){
 const src=await load(file)
 const stream=new Blob([src]).stream().pipeThrough(new DecompressionStream('gzip'))
 const data=new Uint8Array(await new Response(stream).arrayBuffer())
 if(data.byteLength!==bytes)throw Error('Unexpected model size '+file)
 return data
}
export function gpuBlock(device,usage,label,src){
 const buffer=device.createBuffer({label,size:src.byteLength,usage,mappedAtCreation:true})
 // Preserve element width for uint16 grid indices and float32 measurements.
 new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(src.buffer,src.byteOffset,src.byteLength))
 buffer.unmap()
 return buffer
}
