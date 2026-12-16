import {common} from './common.js'
import {placement} from './room-model.js'
import {gpuBlock} from './pieces.js'

// A single template is drawn once per visible source triangle. X and Y in
// the template index are integer barycentric weights. The GPU picks ONE
// level for all visible panels, so neighbours always share their samples.
const packed=`
struct Roll {
 x:f32,y:f32,z:f32,n:u32,u:f32,v:f32,dye:u32,mat:u32,a:u32,b:u32,
}
fn xyz(p:Roll)->vec3f{return vec3f(p.x,p.y,p.z);}
`

const selectFaces=common+placement+packed+`
@group(0) @binding(1) var<storage,read> vertices:array<Roll>;
@group(0) @binding(2) var<storage,read> indices:array<u32>;
@group(0) @binding(3) var<storage,read_write> boundary:array<atomic<u32>>;
@group(0) @binding(4) var<storage,read_write> patches:array<vec4u>;
@group(0) @binding(5) var<storage,read_write> batch:array<atomic<u32>>;
fn face(i:u32)->vec3u{return vec3u(indices[i],indices[i+1u],indices[i+2u]);}
fn garment(k:u32)->bool{return k==12u||k==13u||k==14u||k==25u||k==26u||k==27u||k==28u||k==29u||k==30u;}
// Away from an open chart edge every neighbour appears twice in the
// triangle fan. Cancel those pairs. Unpaired UV seams stay welded when
// the displacement sample differs across a cut.
@compute @workgroup_size(128)
fn findEdges(@builtin(global_invocation_id) id:vec3u){
 let i=id.x*3u;
 if(i>=arrayLength(&indices)){return;}
 let t=face(i);
 if(!garment(vertices[t.x].dye>>24u)){return;}
 atomicXor(&boundary[t.x],t.y^t.z);
 atomicXor(&boundary[t.y],t.z^t.x);
 atomicXor(&boundary[t.z],t.x^t.y);
}
fn outside(p:vec3f)->u32{
 let a=p*1000.;
 let c=project(boundPoint(a));
 let edge=c.ww*1.014+1.85*cam.projection.xy;
 let tests=vec4f(c.xy,-c.xy)>edge.xyxy;
 return dot(select(vec4u(0),vec4u(1,2,4,8),tests),vec4u(1))|select(0u,16u,c.w<1.);
}
@compute @workgroup_size(128)
fn selectPatches(@builtin(global_invocation_id) id:vec3u){
 let i=id.x*3u;
 if(i>=arrayLength(&indices)){return;}
 let t=face(i);
 let a=vertices[t.x];
 if(!garment(a.dye>>24u)){return;}
 if((outside(xyz(a))&outside(xyz(vertices[t.y]))&outside(xyz(vertices[t.z])))!=0u){return;}
 let edge=vec3u(atomicLoad(&boundary[t.x]),atomicLoad(&boundary[t.y]),atomicLoad(&boundary[t.z]));
 let flags=dot(select(vec3u(0),vec3u(1,2,4),edge!=vec3u(0)),vec3u(1));
 patches[atomicAdd(&batch[1],1u)]=vec4u(t,flags);
}
@compute @workgroup_size(1)
fn chooseGrid(){
 let count=atomicLoad(&batch[1]);
 let maxFaces=select(510000u,1400000u,cam.cloth.x>.5);
 let wanted=u32(clamp(ceil(cam.region.w*2.85),2.,64.));
 let grid=array<u32,10>(2,4,6,8,12,16,24,32,48,64);
 var n=2u;
 var start=0u;
 for(var j=1u;j<10u;j++){
  let next=grid[j];
  if(next>wanted||count*next*next>maxFaces){break;}
  start+=3u*n*n;n=next;
 }
 atomicStore(&batch[0],n*n*3u);
 atomicStore(&batch[2],start);
 atomicStore(&batch[5],n);
}
`
export const patches=packed+`
@group(0) @binding(25) var<storage,read> rolls:array<Roll>;
@group(0) @binding(26) var<storage,read> cells:array<vec4u>;
@group(0) @binding(27) var<storage,read> batch:array<u32>;
fn decode(p:Roll)->Input{
 return Input(xyz(p),unpack4x8snorm(p.n),vec2f(p.u,p.v),
  unpack4x8unorm(p.dye),unpack4x8unorm(p.mat),vec4f(unpack2x16float(p.a),unpack2x16float(p.b)));
}
@vertex fn reliefVertex(@builtin(vertex_index) ix:u32,@builtin(instance_index) inst:u32)->Draw{
 let face=cells[inst];let n=batch[5];
 let a=decode(rolls[face.x]);let b=decode(rolls[face.y]);let c=decode(rolls[face.z]);
 let i=ix&127u;let j=ix>>7u;
 let xy=vec2f(f32(i),f32(j))/f32(n);
 let w=vec3f(1.-xy.x-xy.y,xy);
 let uv=w.x*a.uv+w.y*b.uv+w.z*c.uv;
 let aux=w.x*a.aux+w.y*b.aux+w.z*c.aux;
 let dye=w.x*a.dye+w.y*b.dye+w.z*c.dye;
 let normal=w.x*a.n+w.y*b.n+w.z*c.n;
 let kind=u32(round(255.*a.dye.w));
 let layer=weaveLayer(kind);
 let scale=yarnTile(layer);
 let p=patternUV(kind,uv,aux);
 let yarn=textureSampleLevel(weave,clothSampler,p/scale,layer,0.);
 let edge=vec3u(1u,2u,4u)&vec3u(face.w);
 let seam=seamRelief(kind,aux).x;
 let held=dot(w,select(vec3f(1.),vec3f(0.),edge!=vec3u(0)));
 let clear=smoothstep(0.,.42,held);
 // Limit short waves at lower grid densities. Keep the pressed seam
 // and the broad silhouette. No positional detail is painted here.
 let aa=smoothstep(3.,29.,f32(n));
 let h=clear*cam.cloth.y*(seam+(yarn.z-.5)*.4*aa);
 let pos=a.w+xy.x*(b.w-a.w)+xy.y*(c.w-a.w)+normalize(normal.xyz)*h*.001;
 let mat=w.x*a.mat+w.y*b.mat+w.z*c.mat;
 return projectClothing(Input(pos,normal,uv,dye,mat,aux));
}
`

function grids(){
 const out=[]
 for(const n of [2,4,6,8,12,16,24,32,48,64]){
  for(let i=0;i<n;i++)for(let j=0;j<n-i;j++){
   const k=i+j*128
   out.push(k,k+1,k+128)
   if(i+j+1<n)out.push(k+1,k+129,k+128)
  }
 }
 return new Uint16Array(out)
}

export async function makeGrid({device,cam,module,group,pipeline,inputs}){
 const B=GPUBufferUsage
 const m=await module('Cloth patch selection',selectFaces)
 const [edges,pick,limit]=await Promise.all(['findEdges','selectPatches','chooseGrid'].map(entryPoint=>
  device.createComputePipelineAsync({label:entryPoint,layout:'auto',compute:{module:m,entryPoint}})))
 const triangles=gpuBlock(device,B.INDEX,'Barycentric grids',grids())
 function attach(v,i,rig){
  const marks=device.createBuffer({label:'Open pattern edges',size:rig.vertex*4,usage:B.STORAGE|B.COPY_DST})
  const cells=device.createBuffer({label:'Visible fabric',size:rig.indices/3*16,usage:B.STORAGE})
  const batch=device.createBuffer({label:'Yarn grid indirect',size:32,usage:B.COPY_DST|B.COPY_SRC|B.INDIRECT|B.STORAGE})
  const mark=group(edges,[[1,v],[2,i],[3,marks]])
  const list=group(pick,[[0,cam],[1,v],[2,i],[3,marks],[4,cells],[5,batch]])
  const size=group(limit,[[0,cam],[5,batch]])
  const clothed=group(pipeline,[...inputs,[25,v],[26,cells],[27,batch]])
  const plain=[]
  for(const [kind,,,start,count] of rig.anchors){
   if([12,13,14,25,26,27,28,29,30].includes(kind))continue
   const prev=plain.at(-1)
   if(prev&&prev[0]+prev[1]===start)prev[1]+=count
   else plain.push([start,count])
  }
  let ready=false,enabled=false
  function select(encoder,lens){
   enabled=lens[3]===1&&lens[25]===0&&lens[30]>0&&lens[31]>1.37&&lens[100]!==3
   if(!enabled)return
   encoder.clearBuffer(batch)
   if(!ready)encoder.clearBuffer(marks)
   const pass=encoder.beginComputePass({label:'Visible pattern pieces'})
   const call=(pipe,set,n)=>{pass.setPipeline(pipe);pass.setBindGroup(0,set);pass.dispatchWorkgroups(n)}
   const groups=Math.ceil(rig.indices/(3*128))
   if(!ready){call(edges,mark,groups);ready=true}
   call(pick,list,groups);call(limit,size,1)
   pass.end()
  }
  return {select,get enabled(){return enabled},
   draw(pass){
    for(const [start,count] of plain)pass.drawIndexed(count,1,start)
    pass.setPipeline(pipeline);pass.setBindGroup(0,clothed)
    pass.setIndexBuffer(triangles,'uint16')
    pass.drawIndexedIndirect(batch,0)
   },
   stats(encoder,out){
    if(enabled)encoder.copyBufferToBuffer(batch,0,out,80,24)
   },
   release(){marks.destroy();batch.destroy();cells.destroy()}
  }
 }
 return {attach,release(){triangles.destroy()}}
}
