import {common} from './common.js'
import {placement} from './room-model.js'

// Cosine-weighted diffuse transport in the portrait studio. All dimensions
// are in head-local mm. A lamp moves independently of the observer.
// Six quads per axis are integrated over each of the six room surfaces.
// The form factors only depend on the enclosure. No time-varying input
// is baked into the exchange matrix.
const dim=6
const patches=dim*dim*6
const levels=12
const transfer=common+placement+`
struct Patch{center:vec4f,normal:vec4f,rho:vec4f}
@group(0) @binding(1) var<storage,read> panels:array<Patch>;
@group(0) @binding(2) var<storage,read_write> ff:array<f32>;
@group(0) @binding(3) var<storage,read_write> radiance:array<vec4f>;
@group(0) @binding(4) var<storage,read_write> irradiance:array<vec4f>;
@group(0) @binding(5) var hallGrid:texture_3d<f32>;
@group(0) @binding(6) var linear:sampler;
const count=${patches}u;
const pi=3.14159265;
fn areaWeight(d:vec3f,f:Patch)->f32{
 let d2=dot(d,d);
 // Approximate the angular size of an equal-area disc. This also
 // avoids a point singularity close to a floor or wall.
 return max(0.,-dot(d,f.normal.xyz))*inverseSqrt(max(d2,1.))*f.center.w/
  (pi*d2+.53*f.center.w);
}
@compute @workgroup_size(64)
fn prepare(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=count){return;}
 let a=panels[i];
 var sum=0.;
 for(var j=0u;j<count;j++){
  let b=panels[j];
  let d=b.center.xyz-a.center.xyz;
  let frac=max(0.,dot(a.normal.xyz,d))*inverseSqrt(max(1.,dot(d,d)))*areaWeight(d,b);
  ff[i*count+j]=frac;
  sum+=frac;
 }
 for(var j=0u;j<count;j++){ff[i*count+j]/=max(.001,sum);}
}
var<workgroup> prev:array<vec3f,${patches}>;
@compute @workgroup_size(${patches})
fn exchange(@builtin(local_invocation_index) i:u32){
 let tile=panels[i];
 let normal=tile.normal.xyz;
 let p=tile.center.xyz;
 // Shadow of the subject on the envelope, approximated by a capsule.
 let ray=cam.lamp.xyz-p;
 let range2=max(dot(ray,ray),1.);
 let mid=vec3f(0.,clamp(p.y*.35,-1380.,8.),0.);
 let u=clamp(dot(mid-p,ray)/range2,0.,1.);
 let reach=length(p+u*ray-mid);
 let visibility=smoothstep(64.,245.,reach);
 let attenuation=444000./(range2+cam.lamp.w*cam.lamp.w);
 let spot=max(0.,dot(normal,ray)*inverseSqrt(range2));
 let bulb=spot*attenuation*cam.lampColor.rgb*cam.lampColor.w*visibility;
 // A broad strip of daylight entering the enclosure. Its position
 // follows the directional source, even with a stationary camera.
 let toward=cam.light.xyz;
 let transit=p-toward*dot(toward,p);
 let aperture=.25+.75*exp(-dot(transit,transit)*.00000029);
 let daylight=vec3f(.957,1.,1.097)*max(0.,dot(toward,normal))*aperture*cam.room.y;
 let ceiling=cam.room.z*max(0.,normal.y)*vec3f(.081,.091,.11);
 let incident=tile.rho.rgb*(daylight*mix(1.,.276,cam.scene.y)+bulb+ceiling*(1.-cam.scene.y));
 prev[i]=incident;
 workgroupBarrier();
 for(var k=0u;k<3u;k++){
  var gathered=vec3f(0.);
  for(var j=0u;j<count;j++){gathered+=prev[j]*ff[i*count+j];}
  workgroupBarrier();
  prev[i]=incident+tile.rho.rgb*gathered;
  workgroupBarrier();
 }
 radiance[i]=vec4f(prev[i],1.);
}
// Project dynamic radiance to second order spherical harmonics at a
// column of probes spanning the entire figure. Cosine convolution is
// folded into these coefficients. Equal radiance gives equal irradiance.
@compute @workgroup_size(16)
fn projectRoom(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=${levels}u){return;}
 let p=vec3f(0.,180.-f32(i)*154.,38.);
 var coeff:array<vec3f,9>;
 var energy=0.;
 for(var j=0u;j<count;j++){
  let tile=panels[j];
  let d=tile.center.xyz-p;
  let omega=areaWeight(d,tile);
  let u=normalize(d);
  let e=omega*radiance[j].rgb;
  coeff[0]+=e;
  coeff[1]+=e*(2.*u.x);
  coeff[2]+=e*(2.*u.y);
  coeff[3]+=e*(2.*u.z);
  coeff[4]+=e*(3.75*u.x*u.y);
  coeff[5]+=e*(3.75*u.y*u.z);
  coeff[6]+=e*(3.75*u.x*u.z);
  coeff[7]+=e*(.9375*(u.x*u.x-u.y*u.y));
  coeff[8]+=e*(.3125*(3.*u.z*u.z-1.));
  energy+=omega;
 }
 let v=clamp((toHall(p)-vec3f(-5.45,.08,-8.6))/vec3f(10.89,7.8,16.98),vec3f(0.),vec3f(1.));
 let pos=(v*vec3f(24.,17.,37.)+.5)/vec3f(25.,18.,38.);
 for(var j=0u;j<9u;j++){
  irradiance[i*9u+j]=vec4f(coeff[j]/max(.001,energy),1.);
  let coord=vec3f(pos.xy,(pos.z+f32(j))/9.);
  let base=textureSampleLevel(hallGrid,linear,coord,0.).rgb;
  irradiance[(i+${levels}u)*9u+j]=vec4f(base*cam.scene.y*cam.room.z,1.);
 }
}
`

export const roomLighting=placement+`
@group(0) @binding(12) var<storage,read> probes:array<vec4f>;
fn indirect(p:vec3f,n:vec3f)->vec3f{
 let v=clamp((180.-p.y)/154.,0.,${levels-1}.0);
 let k=min(u32(v),${levels-2}u);let a=9u*k;let amount=v-f32(k);
 let h=array<f32,9>(1.,n.x,n.y,n.z,n.x*n.y,n.y*n.z,n.x*n.z,n.x*n.x-n.y*n.y,3.*n.z*n.z-1.);
 let m=worldNormal(n);
 let sh=array<f32,9>(1.,m.x,m.y,m.z,m.x*m.y,m.y*m.z,m.x*m.z,m.x*m.x-m.y*m.y,3.*m.z*m.z-1.);
 var value=vec3f(0.);
 var hall=vec3f(0.);
 for(var j=0u;j<9u;j++){
  value+=h[j]*mix(probes[a+j].rgb,probes[a+j+9u].rgb,amount);
  let sampleAt=a+j+${levels}u*9u;
  hall+=sh[j]*mix(probes[sampleAt].rgb,probes[sampleAt+9u].rgb,amount);
 }
 return (max(vec3f(0.),value)+max(vec3f(0.),hall)*vec3f(.683,.671,.682))*cam.room.x;
}
`

function enclosure(){
 // Cell bounds come from the game plan, in mm relative to the avatar.
 const bounds=[[-6003,4712],[-1603,6095],[-3314,13343]]
 // Left return, cool window surround, wood floor, ceiling, rear and front.
 const rho=[[.57,.553,.52],[.576,.622,.682],[.441,.318,.24],[.781,.79,.799],[.481,.49,.5],[.667,.651,.622]]
 const tiles=[]
 for(let side=0;side<6;side++){
  const axis=side>>1
  const p=(axis+1)%3,q=(axis+2)%3
  const normal=[0,0,0];normal[axis]=1-2*(side%2)
  const cell=i=>(bounds[i][1]-bounds[i][0])/dim
  for(let i=0;i<dim;i++)for(let j=0;j<dim;j++){
   const pos=[0,0,0]
   pos[axis]=bounds[axis][side%2];pos[p]=bounds[p][0]+cell(p)*(i+.5);pos[q]=bounds[q][0]+cell(q)*(j+.5)
   tiles.push(...pos,cell(p)*cell(q),...normal,0,...rho[side],0)
  }
 }
 return new Float32Array(tiles)
}
export async function makeRoom({buffer,cam,compute,module,hall,linear}){
 const storage=GPUBufferUsage.STORAGE
 const data=enclosure()
 const geometry=buffer('Diffuse wall patches',storage,data.byteLength,data)
 const factors=buffer('Form factors',storage,patches*patches*4)
 const field=buffer('Reflected radiance',storage,patches*16)
 const sh=buffer('Diffuse probes',storage|GPUBufferUsage.COPY_SRC,levels*18*16)
 const resources=[cam,geometry,factors,field,sh,hall.probes,linear]
 const m=await module('Dynamic radiosity',transfer)
 const [prepare,exchange,deposit]=await Promise.all([
  compute(m,'prepare',resources,[1,2]),compute(m,'exchange',resources,[0,1,2,3]),
  compute(m,'projectRoom',resources,[0,1,3,4,5,6])])
 let ready=false
 function update(encoder){
  const pass=encoder.beginComputePass({label:'Diffuse exchange and SH projection'})
  if(!ready){prepare(pass,Math.ceil(patches/64));ready=true}
  exchange(pass,1);deposit(pass,Math.ceil(levels/16))
  pass.end()
 }
 return {sh,update}
}
