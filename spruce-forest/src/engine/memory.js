// Nominal resource payload. Driver tiling, swapchain buffers, staging,
// pipeline binaries and temporary browser image decode storage are excluded.
export function textureBytes(t) {
  if(!t) return 0;
  let bytes=0;
  const compressed=t.format.startsWith('bc');
  const pixelBytes=t.format==='r8unorm'?1:t.format==='rgba16float'?8:t.format==='rg16float'?4:t.format==='rg8unorm'?2:4;
  for(let mip=0;mip<t.mipLevelCount;mip++) {
    const w=Math.max(1,t.width>>mip),h=Math.max(1,t.height>>mip);
    const slice=compressed?Math.ceil(w/4)*Math.ceil(h/4)*(t.format.startsWith('bc1')?8:16):w*h*pixelBytes;
    bytes+=slice*t.depthOrArrayLayers*t.sampleCount;
  }
  return bytes;
}
export function residentBytes(renderer) {
  const r=renderer,s=r.shoots;
  const textures=[r.standLight.texture,r.shoreTissue,r.bushTissue,r.exposedWood,r.microBark,...r.contactMaps,...r.maps,...(r.atlases||[]),r.shadowDepth,r.hdr,r.msaa,r.depth,...r.temporal.textures,r.environment.cube,r.environment.lut];
  const buffers=[r.litterField,r.impressions,r.rootField.buffer,r.treeFit,r.standLight.uniform,r.frameUniform.buffer,...r.shadowUniforms.map(v=>v.buffer),r.temporal.uniform,
    r.exposure.buffer,r.sceneList.buffer,...r.shadowLists.map(v=>v.buffer),
    r.environment.sh,s.sprays,s.compacted,s.treeJobs,s.params,s.args,s.partBounds];
  const external=new Set([...r.world.scene.renderables].map(x=>x.mesh));
  const gameGeometry=[...external].reduce((n,m)=>n+m.bytes,0);
  return r.world.geometryBytes+gameGeometry+textures.reduce((n,t)=>n+textureBytes(t),0)
    +buffers.reduce((n,b)=>n+(b?.size||0),0);
}
