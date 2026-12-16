export const strandFrame=`
// Exponential map of the local guide rotation in radians.
fn swing(v:vec3f,r:vec3f)->vec3f{
 let t=length(r);
 let axis=r/max(t,.000001);
 let c=cos(t);
 return c*v+sin(t)*cross(axis,v)+(1.-c)*axis*dot(axis,v);
}
fn plait(v:vec3f,pose:vec4f)->vec3f{
 let base=vec3f(-3.,-21.,-102.);
 let p=v-base;
 return base+swing(vec3f(p.x,p.y*pose.w,p.z),pose.xyz);
}
`
// Distances in mm, velocities in mm/s. Each invocation owns a chain.
// A combed rest shape already includes upright gravity. The integrator
// adds the change in gravity measured in the skull frame.
export const groomDynamics=`
struct Control {
 layoutA:vec4u, // points, strands, root map word, type
 flags:vec4u, // reset, has pose, substeps, debug
 lengthTime:vec4f, // visible length, dt, time, air
 gravity:vec4f, // world gravity in head space relative to rest
 air:vec4f, // relative air, m/s
 angular:vec4f, // angular velocity (rad/s)
 alpha:vec4f, // angular acceleration (rad/s^2)
 linear:vec4f, // acceleration at the neck (mm/s^2)
}
struct Fibre { center:vec4f, along:u32, base:u32, pigment:u32, kind:u32 }
@group(0) @binding(0) var<uniform> cfg:Control;
@group(0) @binding(1) var<storage,read> stream:array<u32>;
@group(0) @binding(2) var<storage,read_write> points:array<Fibre>;
@group(0) @binding(3) var<storage,read_write> links:array<u32>;
@group(0) @binding(4) var<storage,read_write> velocity:array<vec4f>;
@group(0) @binding(5) var<storage,read> offsets:array<u32>;
@group(0) @binding(6) var<storage,read_write> skin:array<f32>;
fn pair(a:u32)->vec2f{return vec2f(vec2i(bitcast<i32>(a<<16u)>>16u,bitcast<i32>(a)>>16u));}
fn position(i:u32)->vec4f{
 let xyz=vec4f(pair(stream[i*5u]),pair(stream[i*5u+1u]));
 return xyz/vec4f(72.,72.,72.,16384.);
}
fn shift(i:u32)->f32{
 let x=offsets[i>>1u]>>((i&1u)*16u);
 return f32(bitcast<i32>(x<<16u)>>16u)/1024.;
}
fn unit(v:vec3f)->vec3f{return v*inverseSqrt(max(1.e-10,dot(v,v)));}
// Per-cut root dulling and beard colour. The same field is interpolated
// on every vertex introduced by local tessellation.
@compute @workgroup_size(128)
fn growth(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=cfg.flags.w){return;}
 let start=5u*cfg.layoutA.x+cfg.layoutA.y+1u;
 let v=f32((stream[start+i/4u]>>((i%4u)*8u))&255u)/255.;
 if(cfg.layoutA.w==2u){skin[i*20u+3u]=-log(max(.001,1.-v))/.45;}
 else{skin[i*20u+7u]=v*8.-4.;}
}
@group(0) @binding(7) var<storage,read_write> linkage:array<vec4f>;
${strandFrame}
// Two damped bending modes per fibre. The effective lever varies with
// length, binding and curl. Integrate the torque due to gravity, local
// air velocity and the angular acceleration of the head at 120 Hz.
fn bend(k:u32,anchor:vec3f,lever:f32,stiffness:f32,mobility:f32,drag:f32,braid:bool)->vec3f{
 var r=velocity[k].xyz;
 var omega=velocity[k+1u].xyz;
 if(cfg.flags.x!=0u||mobility<.0001){r=vec3f(0.);omega=vec3f(0.);}
 let dt=cfg.lengthTime.y;
 let grav=cfg.gravity.xyz-vec3f(0.,9810.,0.);
 let neck=vec3f(0.,-48.,-9.);
 let gust=1.+.037*sin(dot(anchor,vec3f(.024,.017,.007))+cfg.lengthTime.z*4.77);
 for(var s=0u;s<cfg.flags.z;s++){
  let radial=swing(vec3f(0.,-1.,0.),r);
  let arm=radial*lever;
  let p=anchor+arm-neck;
  let v=cross(omega,arm);
  let spin=cfg.angular.xyz;
  let acceleration=cfg.linear.xyz+cross(cfg.alpha.xyz,p)+cross(spin,cross(spin,p))+2.*cross(spin,v);
  let relative=cfg.air.xyz-.001*(v+cross(spin,p));
  let pressure=relative*(drag*length(relative)+6.)*gust*cfg.lengthTime.w;
  let a=grav+pressure-acceleration;
  let torque=cross(radial,a)*(mobility/lever);
  let damping=1.43*sqrt(stiffness+mobility*length(a)/lever);
  omega=(omega+dt*(torque-stiffness*r))/(1.+dt*damping);
  omega*=min(1.,27./max(.001,length(omega)));
  r+=dt*omega;
  let theta=length(r);
  if(theta>3.105){
   let axis=r/theta;
   omega-=axis*max(0.,dot(omega,axis));
   r=axis*3.105;
  }
  if(braid){
   // The tied length may turn freely, but cannot swing into the neck.
   let end=plait(vec3f(3.,-236.,-145.),vec4f(r,cfg.lengthTime.x));
   let gap=end.z-mix(-76.,-118.,smoothstep(-117.,-25.,end.y));
   if(gap>0.){r.x+=gap/max(103.,lever*1.52)*cos(r.z);omega.x*=.45;}
  }
 }
 velocity[k]=vec4f(r,0.);velocity[k+1u]=vec4f(omega,0.);
 return r;
}
// Slide along an ellipsoid. A root may sit closer to its own scalp than
// the proxy. The constraint never displaces a stationary rest hairstyle.
fn contact(prev:vec3f,q:vec3f,rest:vec3f,radius:vec3f,c:vec3f,arc:f32)->vec3f{
 let p=(q-c)/radius;
 let inside=dot(p,p);
 if(inside>=1.){return q;}
 let limit=min(1.,length((rest-c)/radius));
 let gap=limit-sqrt(inside);
 if(gap<.0001){return q;}
 let grad=p/radius;
 let shifted=q+grad*gap*sqrt(inside)/max(1.e-9,dot(grad,grad));
 return prev+arc*unit(shifted-prev+.00001*(q-prev));
}

@compute @workgroup_size(64)
fn groom(@builtin(global_invocation_id) id:vec3u){
 let j=id.x;if(j>=cfg.layoutA.y){return;}
 let start=cfg.layoutA.x*5u+j;
 let range=stream[start];let first=range&0xffffffu;let end=stream[start+1u]&0xffffffu;
 let facial=cfg.layoutA.w==2u;
 let anchor=position(first).xyz;
 let reset=cfg.flags.x!=0u;
 var offset=vec3f(0.);
 if(facial&&cfg.flags.y!=0u){
  let root=stream[cfg.layoutA.z+j];
  if(cfg.flags.y==2u){
   let i=root*4u;
   offset=bitcast<vec3f>(vec3u(offsets[i],offsets[i+1u],offsets[i+2u]));
  }else{
   let i=root*3u;
   offset=vec3f(shift(i),shift(i+1u),shift(i+2u));
  }
 }
 let lengthScale=cfg.lengthTime.x;
 let gain=1.+(lengthScale-1.)*select(1.,f32(range>>24u)/255.,lengthScale>1.);
 let cut=u32(cfg.linear.w);
 let headShort=cut==1u;
 let tied=cut>=3u;
 let tail=cut>=4u&&f32(first-j)<cfg.air.w;
 let braid=tail&&cut==5u;
 let loose=select(f32(first-j)>=cfg.gravity.w,false,tail);
 let extent=max(1.,distance(position(end-1u).xyz,anchor));
 var lengthMM=extent*lengthScale;
 var mobility=smoothstep(1.,58.,lengthMM);
 var windDrag=mix(59.,71.,smoothstep(31.,220.,lengthMM));
 var origin=anchor;
 if(headShort){
  // Closely coiled hair is much stiffer than hair with a free tip.
  mobility*=.32;windDrag*=.59;
 }else if(tied&&!tail){
  mobility*=select(.00001,.073,loose);lengthMM=min(lengthMM,36.);
 }else if(braid){
  origin=vec3f(-3.,-21.,-102.);lengthMM=228.*lengthScale;
  windDrag=33.;mobility=.819;
 }
 let tension=5.1+2340./(1.+pow(lengthMM/19.,3.48));
 let arm=clamp(.541*lengthMM,41.,176.);
 var tip=vec3f(0.);
 var mid=vec3f(0.);
 if(!facial){
  tip=bend(j*4u,origin,arm,tension,mobility,windDrag,braid);
  if(!braid){
   mid=bend(j*4u+2u,origin,arm*.72,tension*3.06+16.,mobility*.574,windDrag*.66,false);
  }
  if(j==0u){linkage[0]=select(vec4f(0.),vec4f(tip,lengthScale),braid);}
 }
 var prev=anchor;
 var relaxed=anchor;
 for(var i=first;i<end;i++){
  let source=position(i);
  let t=f32(i-first)/f32(max(1u,end-first-1u));
  let extra=select(0.,max(0.,gain-1.)*smoothstep(.05,.94,t),!facial&&(!tied||tail));
  let rest=source.xyz+(source.xyz-anchor)*extra;
  let u=unpack4x8unorm(stream[i*5u+2u]);
  let v=unpack4x8unorm(stream[i*5u+3u]);
  let color=stream[i*5u+4u];
  var d=source.w;var q=rest;
  var dir=stream[i*5u+2u];var normal=stream[i*5u+3u];
  if(i!=first&&reset){links[i-1u-j]=i-1u;}
  if(facial){
   q=anchor+gain*(source.xyz-anchor)+offset;
  }else if(braid){
   q=plait(source.xyz,vec4f(tip,lengthScale));
   dir=pack4x8unorm(vec4f(.5+.5*unit(swing(u.xyz*2.-1.,tip)),u.w));
   normal=pack4x8unorm(vec4f(.5+.5*unit(swing(v.xyz*2.-1.,tip)),v.w));
  }else if(i>first){
   if(lengthScale<.99999&&(!tied||tail||loose)){
    d*=1.-smoothstep(lengthScale-clamp(1.-lengthScale,.015,.18),lengthScale,t);
   }
   let delta=rest-relaxed;
   let arc=length(delta);
   let root=mix(.046,.124,smoothstep(39.,147.,extent));
   let angle=mix(mid,tip,smoothstep(.285,.884,t))*smoothstep(root,.525,t);
   var rod=swing(delta,angle);
   q=prev+rod;
   if(!headShort&&dot(angle,angle)>.0000001){
    q=contact(prev,q,rest,vec3f(81.,102.,99.),vec3f(0.,18.,-7.),arc);
    q=contact(prev,q,rest,vec3f(71.,91.,92.),vec3f(0.,-19.,8.),arc);
    if(q.y< -62.){q=contact(prev,q,rest,vec3f(56.,95.,65.),vec3f(0.,-122.,-4.),arc);}
   }
   let tangent=unit(swing(u.xyz*2.-1.,angle)+.78*(unit(q-prev)-unit(rod)));
   dir=pack4x8unorm(vec4f(.5+.5*tangent,u.w));
   normal=pack4x8unorm(vec4f(.5+.5*unit(swing(v.xyz*2.-1.,angle)),v.w));
  }
  relaxed=rest;prev=q;
  points[i]=Fibre(vec4f(q,d),dir,normal,color,color>>24u);
 }
}
`
