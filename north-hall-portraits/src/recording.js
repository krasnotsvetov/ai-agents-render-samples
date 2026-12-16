import {unpackPiece,gpuBlock} from './pieces.js'

// Absolute positions are solved from the authored weights each frame.
// Distances use millimetres. An anchor for a shorter cut retains the
// source follicle index even if the remaining beard has fewer strands.
const solve=`
struct Point {
 rest:vec3f, slot:u32,
 normal:vec3f, pose:u32,
 margins:vec3f, span:u32,
}
@group(0) @binding(0) var<storage,read> points:array<Point>;
@group(0) @binding(1) var<storage,read> basis:array<vec4u>;
@group(0) @binding(2) var<storage,read> frame:array<f32>;
@group(0) @binding(3) var<storage,read_write> skin:array<f32>;
@group(0) @binding(4) var<storage,read_write> parts:array<f32>;
@group(0) @binding(5) var<storage,read_write> fibres:array<f32>;
@group(0) @binding(6) var<storage,read_write> anchors:array<vec4f>;
fn axis(i:u32)->vec3f{return vec3f(frame[i],frame[i+1u],frame[i+2u]);}
@compute @workgroup_size(128)
fn perform(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&points)){return;}
 let q=points[id.x];
 let k=q.pose;
 let kind=q.slot>>26u;
 let dst=q.slot&0x3ffffffu;
 var p=vec3f(0.);
 var n=vec3f(0.);
 let first=q.span&0xffffffu;
 let end=first+(q.span>>24u);
 for(var j=first;j<end;j++){
  let b=basis[j];let w=frame[k+20u+b.w];
  let x=bitcast<vec3i>(b.xyz);
  p+=vec3f((x<<vec3u(16u))>>vec3u(16u))*w;
  n+=vec3f(x>>vec3u(16u))*w;
 }
 let rotation=mat3x3f(axis(k),axis(k+4u),axis(k+8u));
 p*=1000./1048576.;
 if(kind==12u){anchors[dst]=vec4f(rotation*p,0.);return;}
 p=rotation*(q.rest+p)+axis(k+12u);
 n=normalize(rotation*(q.normal+n/16383.));
 if(kind==1u){
  let h=q.margins.x-q.margins.y;
  let hi=q.margins.x-h*frame[k+16u];
  let lo=q.margins.y+h*frame[k+17u];
  let gap=min(hi-q.margins.z,q.margins.z-lo);
  p.z-=1.28*(1.-smoothstep(-1.44,-.58,gap));
  parts[12u*dst+8u]=hi;
  parts[12u*dst+9u]=lo;
 }
 for(var c=0u;c<3u;c++){
  if(kind==0u){skin[20u*dst+c]=p[c];skin[20u*dst+4u+c]=n[c];}
  else if(kind>=13u){fibres[8u*dst+c]=p[c];}
  else{parts[12u*dst+c]=p[c];parts[12u*dst+3u+c]=n[c];}
 }
}
`

export async function makeRecording({device,module,group,load,surface,parts,fibres,anchors}){
 const meta=await load('take.json','json')
 const {count,stride,timestamps,vertices,blocks}=meta
 if(meta.format!==1||count!==timestamps.length||!Number.isInteger(count)||count<2||
    !timestamps.every((n,i)=>Number.isFinite(n)&&(!i||n>timestamps[i-1]))||
    blocks.points.bytes!==48*vertices||blocks.basis.bytes%16||blocks.frames.bytes!==stride*count*4)
  throw Error('Invalid expression track data')
 const decode=key=>unpackPiece(load,blocks[key].file,blocks[key].bytes)
 const shader=await module('Expression track',solve)
 const [pipe,points,basis,rows]=await Promise.all([
  device.createComputePipelineAsync({label:'Facial muscles and gaze',layout:'auto',compute:{module:shader,entryPoint:'perform'}}),
  decode('points'),decode('basis'),decode('frames')])
 const data=new Float32Array(rows.buffer)
 const B=GPUBufferUsage
 const records=gpuBlock(device,B.STORAGE,'Expression bindings',points)
 const deltas=gpuBlock(device,B.STORAGE,'Sparse face shapes',basis)
 const weights=device.createBuffer({label:'Keyed muscle weights',usage:B.STORAGE|B.COPY_DST,size:4*stride})
 const bind=group(pipe,[[0,records],[1,deltas],[2,weights],[3,surface],[4,parts],[5,fibres],[6,anchors]])
 function apply(encoder,index){
  if(!Number.isInteger(index)||index<0||index>=count)throw Error('Frame outside the expression track')
  device.queue.writeBuffer(weights,0,data,index*stride,stride)
  const pass=encoder.beginComputePass({label:'Keyed expression'})
  pass.setPipeline(pipe);pass.setBindGroup(0,bind)
  pass.dispatchWorkgroups(Math.ceil(vertices/128));pass.end()
 }
 return {apply,meta,aperture:i=>data.subarray(i*stride+4,i*stride+32),gaze:i=>data.subarray(i*stride,i*stride+4),
   release(){records.destroy();deltas.destroy();weights.destroy()}}
}
