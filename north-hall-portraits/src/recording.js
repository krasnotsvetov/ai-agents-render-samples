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
// The palate, tooth arches and tongue share the mandible transform.
// Redistribute the tongue's closed grid along its long axis. The dense
// end rings make a thin, rounded, mobile tip. The root stays low.
fn dorsum(s:vec3f,lift:f32,cup:f32)->vec3f{
 let t=s.y;
 let h=s.z;
 let front=smoothstep(-.19,.96,t);
 let x=19.84*s.x*(.97-.16*t)*(1.-.33*max(h,0.)*max(h,0.));
 let z=14.16*t+.81*h;
 let dorsal=smoothstep(-.04,.46,h);
 let centre=x+.37*sin(3.21*t);
 let mid=centre/(1.36+.7*front);
 let furrow=(.72+.35*cup)*exp(-mid*mid)*dorsal;
 let edge=pow(min(abs(x)/15.9,1.),2.);
 let y=h*(7.4-1.77*t)+(.62+.86*cup)*edge*dorsal-furrow
      +front*(lift-.83+1.23*t*t)+.18*s.x;
 return vec3f(x,y,z);
}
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
 if(kind==11u && frame[k+16u]>0.){
  let s=normalize(q.rest/vec3f(20.3,8.1,13.5));
  let a=normalize(cross(s,select(vec3f(0.,1.,0.),vec3f(1.,0.,0.),abs(s.y)>.9)));
  let b=cross(s,a);
  let lift=frame[k+17u];let cup=frame[k+18u];
  let d=dorsum(s,lift,cup);
  // Differentiate the deformed patch so moisture reacts to a curled tip.
  let u=dorsum(normalize(s+.003*a),lift,cup)-d;
  let v=dorsum(normalize(s+.003*b),lift,cup)-d;
  n=rotation*normalize(cross(v,u));
  p=rotation*d+axis(k+12u);
  parts[12u*dst+6u]=d.x;
  parts[12u*dst+7u]=d.z;
 }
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
 // Skin is the first transform after the 32-float eye and lip header.
 const gesture=i=>data.subarray(i*stride+48,i*stride+77)
 return {apply,meta,gesture,aperture:i=>data.subarray(i*stride+4,i*stride+32),gaze:i=>data.subarray(i*stride,i*stride+4),
   release(){records.destroy();deltas.destroy();weights.destroy()}}
}
