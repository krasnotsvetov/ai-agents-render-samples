// Each pair spans the first GPU pass through the final canvas write. CPU time
// measures scene update, command recording and submission independently of GPU waits.
export async function renderFrames(renderer,n,submit) {
  if(!Number.isInteger(n)||n<1) throw new RangeError('Expected a positive frame count');
  const device=renderer.device,samples=[];
  let cpuTotal=0;
  if(!renderer.timestamp) {
    for(let i=0;i<n;i++) {
      const t=performance.now(); submit(null); cpuTotal+=performance.now()-t;
      await device.queue.onSubmittedWorkDone(); samples.push(performance.now()-t);
    }
  } else {
    const capacity=Math.min(n,32), bytes=capacity*16;
    const querySet=device.createQuerySet({type:'timestamp',count:capacity*2});
    const result=device.createBuffer({size:bytes,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC});
    const read=device.createBuffer({size:bytes,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    try {
      for(let offset=0;offset<n;offset+=capacity) {
        const batch=Math.min(capacity,n-offset);
        for(let i=0;i<batch;i++) {
          const t=performance.now();
          submit({querySet,start:2*i,end:2*i+1}); cpuTotal+=performance.now()-t;
        }
        const encoder=device.createCommandEncoder();
        encoder.resolveQuerySet(querySet,0,batch*2,result,0);
        encoder.copyBufferToBuffer(result,0,read,0,batch*16);device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const stamps=new BigUint64Array(read.getMappedRange(0,batch*16));
        for(let i=0;i<batch;i++) samples.push(Number(stamps[2*i+1]-stamps[2*i])/1e6);
        read.unmap();
      }
    } finally {querySet.destroy();result.destroy();read.destroy();}
  }
  await renderer.readCounts();
  samples.sort((a,b)=>a-b);
  return {cpuMsAvg:cpuTotal/n,gpuMsAvg:samples.reduce((a,b)=>a+b,0)/n,
    gpuMsMedian:(samples[(n-1)>>1]+samples[n>>1])*.5,gpuMsP95:samples[Math.ceil(.95*n)-1],frames:n};
}
