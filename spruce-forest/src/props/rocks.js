import {PROP_ROCK_U} from './propsMaterial.js';

// Spatial noise shared by the fallen wood geometry.
function hash3(x,y,z,s) {
  let h=Math.imul(x,0x8da6b343)^Math.imul(y,0xd8163841)^Math.imul(z,0xcb1ab31f)^s;
  h=Math.imul(h^(h>>>13),0x5bd1e995);
  return ((h^(h>>>15))>>>0)/4294967296;
}
export function valueNoise(x,y,z,s) {
  const ix=Math.floor(x),iy=Math.floor(y),iz=Math.floor(z);
  const fx=x-ix,fy=y-iy,fz=z-iz;
  const u=fx*fx*(3-2*fx),v=fy*fy*(3-2*fy),w=fz*fz*(3-2*fz);
  const l=(a,b,t)=>a+(b-a)*t;
  const c=(dx,dy,dz)=>hash3(ix+dx,iy+dy,iz+dz,s);
  return l(l(l(c(0,0,0),c(1,0,0),u),l(c(0,1,0),c(1,1,0),u),v),
           l(l(c(0,0,1),c(1,0,1),u),l(c(0,1,1),c(1,1,1),u),v),w);
}

async function readBytes(name) {
  const url=new URL('../../assets/stone-scan/'+name,import.meta.url);
  // The same mesh and dimensions drive headless CPU authoring checks.
  if(url.protocol==='file:' && typeof process!=='undefined' && process.versions?.node) {
    const {readFile}=await import('node:fs/promises');
    const data=await readFile(url);
    return data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);
  }
  const response=await fetch(url);
  if(!response.ok) throw new Error('Stone geometry '+name+' returned '+response.status);
  return response.arrayBuffer();
}

export async function readStoneMeshes() {
  const [directory,bytes]=await Promise.all([readBytes('meshes.json'),readBytes('meshes.bin')]);
  const {prototypes}=JSON.parse(new TextDecoder().decode(directory));
  return prototypes.map(({name,diameterMeters,lods})=>{
    let radius=0;
    const levels=lods.map(({vertexOffset,vertexCount,indexOffset,indexCount})=>{
      const source=new DataView(bytes,vertexOffset,16*vertexCount);
      const vertices=new Float32Array(vertexCount*12);
      for(let i=0;i<vertexCount;i++) {
        const a=i*16,b=i*12;
        const x=source.getFloat32(a,true),y=source.getFloat32(a+4,true),z=source.getFloat32(a+8,true);
        let nx=source.getInt8(a+12)/127,ny=source.getInt8(a+13)/127;
        const nz=1-Math.abs(nx)-Math.abs(ny);
        if(nz<0) {
          const oldX=nx;
          nx=(1-Math.abs(ny))*(nx<0?-1:1);
          ny=(1-Math.abs(oldX))*(ny<0?-1:1);
        }
        const length=Math.hypot(nx,ny,nz);
        const visibility=source.getUint8(a+14)/255,curvature=source.getInt8(a+15)/127;
        vertices.set([x,y,z,nx/length,ny/length,nz/length,PROP_ROCK_U+visibility,curvature,1,1,1,10],b);
        radius=Math.max(radius,Math.hypot(x,y,z));
      }
      return {vertices,indices:new Uint16Array(bytes,indexOffset,indexCount)};
    });
    return {name,diameterMeters,levels,radius};
  });
}

// Keep the scan's proportions under one uniform
// transform. Prefer donors measured nearer the requested physical size.
export function chooseStone(prototypes,diameter,draw) {
  const weights=prototypes.map(({diameterMeters})=>{
    const distance=Math.log(diameter/diameterMeters);
    // A palm-sized donor expanded to metre scale loses its mineral grain.
    return diameter>2.1*diameterMeters?0:Math.exp(-2.7*distance*distance);
  });
  let remaining=draw*weights.reduce((sum,w)=>sum+w,0);
  for(let i=0;i<weights.length;i++) {
    remaining-=weights[i];
    if(remaining<=0) return prototypes[i];
  }
  return prototypes.at(-1);
}
