import {grade} from './daylight.js'
import {common} from './common.js'

// Spread only the light below the surface. The distances in the red,
// green and blue kernels are in mm and map to a different number of
// pixels at each depth. The oily interface is added after diffusion.
// The camera meter evaluates light in linear space at the focal plane.
// One group reduces 96 spiral samples. The GPU never waits for a CPU read.

// The depth belongs to the actual covered sample, including the eyes,
// hair, doorways and lenses. Keep scene-linear RGB and the skin mask
// separate from depth all the way through exposure and the lens.
const depthRead=`
@group(0) @binding(4) var zImage:texture_depth_multisampled_2d;
fn nearPixel(uv:vec2f)->vec2i{
 let size=vec2i(textureDimensions(zImage));
 return clamp(vec2i(uv*vec2f(size)),vec2i(0),size-vec2i(1));
}
fn metres(uv:vec2f)->f32{
 let d=textureLoad(zImage,nearPixel(uv),0);
 return ((.001*length(cam.mount[0].xyz))*cam.projection.z)/(1.-d/cam.projection.w);
}
fn centre()->vec2f{return vec2f(.5)+vec2f(.5,-.5)*vec2f(cam.toward.w,cam.right.w);}
`
const quad=`
struct Full {
 @builtin(position) clip:vec4f, @location(0) uv:vec2f,
}
@vertex
fn quad(@builtin(vertex_index) id:u32)->Full{
 let a=vec2f(f32((id<<1u)&2u),f32(id&2u));
 return Full(vec4f(a*vec2f(2.,-2.)+vec2f(-1.,1.),0.,1.),a);
}
`
export const meter=common+depthRead+`
@group(0) @binding(1) var source:texture_2d<f32>;
@group(0) @binding(2) var linear:sampler;
@group(0) @binding(3) var<storage,read_write> reading:vec4f;
var<workgroup> bins:array<vec2f,128>;
@compute @workgroup_size(128)
fn readScene(@builtin(local_invocation_index) i:u32){
 let focus=cam.scene.x*(.001*length(cam.mount[0].xyz));
 let portrait=1.-smoothstep(1.53,3.98,focus);
 var pair=vec2f(0.);
 if(i<96u){
  let t=(f32(i)+.5)/96.;
  let angle=2.399963*f32(i);
  let sampleAt=vec2f(.5)+vec2f(.5,-.5)*vec2f(cam.toward.w,cam.right.w)+
    mix(vec2f(.368,.426),vec2f(.113,.203),portrait)*vec2f(cos(angle),-sin(angle))*sqrt(t);
  let val=textureSampleLevel(source,linear,sampleAt,0.);
  let lum=clamp(dot(val.rgb,vec3f(.265,.641,.094)),.019,1.497);
  let onSubject=1.-smoothstep(.162,.62,abs(metres(sampleAt)-focus));
  let face=1.-smoothstep(.032,.5,val.a);
  let mass=mix(1.,.05+.95*onSubject,portrait)*(1.-t*.62)*(1.+face*mix(5.8,1.431,portrait));
  pair=vec2f(log(lum),1.)*mass;
 }
 bins[i]=pair;
 workgroupBarrier();
 for(var step=64u;step>0u;step=step/2u){
  if(i<step){bins[i]+=bins[i+step];}
  workgroupBarrier();
 }
 if(i==0u){
  let level=exp(bins[0].x/max(.1,bins[0].y));
  let gain=clamp(pow(.243/level,.471),.963,mix(1.724,1.967,portrait));
  reading=vec4f(gain,level,0.,0.);
 }
}
`
export const post=common+quad+`
@group(0) @binding(1) var diffuse:texture_2d<f32>;
@group(0) @binding(2) var specular:texture_multisampled_2d<f32>;
@group(0) @binding(3) var linear:sampler;
fn spread(uv:vec2f,dir:vec2f,seed:vec4f)->vec3f{
 let stepMM=dir*.5*cam.projection.xy/max(1.,seed.a);
 let pixel=length(stepMM*vec2f(textureDimensions(diffuse)));
 if(pixel<.42||seed.a<1.){return seed.rgb;}
 var total=seed.rgb*vec3f(.301,.483,.639);
 var sum=vec3f(.301,.483,.639);
 for(var i=1;i<=9;i++){
  let t=f32(i)/9.;
  let x=.054+3.38*t*t;
  let p=textureSampleLevel(diffuse,linear,uv+stepMM*x,0.);
  let m=textureSampleLevel(diffuse,linear,uv-stepMM*x,0.);
  let lobe=vec3f(1.465,.738,.417);
  let k=vec3f(x)/lobe;
  let w=(.104+t*.712)*(vec3f(.418,.356,.277)*exp(-k*k)/lobe+
    vec3f(.918,.612,.394)*exp(-k*k*7.));
  let wp=w*(1.-smoothstep(.76+1.25*x,2.1+3.*x,abs(p.a-seed.a)));
  let wm=w*(1.-smoothstep(.76+1.25*x,2.1+3.*x,abs(m.a-seed.a)));
  total+=p.rgb*wp+m.rgb*wm;
  sum+=wp+wm;
 }
 return mix(seed.rgb,total/sum,vec3f(.392,.316,.257));
}
@fragment
fn passX(f:Full)->@location(0) vec4f{
 let seed=textureLoad(diffuse,vec2i(f.clip.xy),0);
 return vec4f(spread(f.uv,vec2f(1,0),seed),seed.a);
}
// Composite exactly the skin samples covered by the rasterizer. A
// fractional alpha on *all* four samples causes a bright seam when the
// teeth or the sclera are subsequently drawn on the uncovered samples.
struct Covered { @location(0) color:vec4f, @builtin(sample_mask) mask:u32 }
@fragment
fn passY(f:Full)->Covered{
 let at=vec2i(f.clip.xy);
 var shine=vec4f(0.);var mask=0u;
 for(var i=0u;i<4u;i++){
  let part=textureLoad(specular,at,i);
  shine+=part;
  if(part.a>.001){mask|=1u<<i;}
 }
 if(mask==0u){discard;}
 let seed=textureLoad(diffuse,at,0);
 let skin=spread(f.uv,vec2f(0,1),seed);
 let rgb=(skin*4.+shine.rgb)/max(1.,shine.a);
 return Covered(vec4f(rgb,1.),mask);
}
`
export const lens=common+depthRead+quad+grade+`
@group(0) @binding(1) var image:texture_2d<f32>;
@group(0) @binding(2) var linear:sampler;
@group(0) @binding(3) var<storage,read> exposure:vec4f;
@group(0) @binding(5) var nearField:texture_2d<f32>;
const lum=vec3f(.2126,.7152,.0722);
const turn=mat2x2f(-.737368879,.675490294,-.675490294,-.737368879);
fn hash(uv:vec2f)->f32{return fract(52.982*fract(dot(uv,vec2f(.06711056,.00583715))));}
fn position(uv:vec2f)->vec3f{
 return vec3f((uv-centre())*vec2f(2.,-2.)/cam.projection.xy,-1.)*metres(uv);
}
fn tangent(p:vec3f,u:vec2f,v:vec2f)->vec3f{
 let a=position(u+v)-p;
 let b=p-position(u-v);
 return select(b,a,abs(a.z)<abs(b.z));
}
// Integrate cosine-weighted visibility in three screen-space slices.
// Use the tangent plane as an unoccluded reference. Comparing a slice
// with its own reference avoids darkening a tilted, flat cheek.
fn integral(h:f32,c:f32,s:f32)->f32{
 let co=clamp(h,-1.,1.);
 let si=sqrt(max(0.,1.-co*co));
 return .5*(c*si*si+s*(acos(co)-si*co));
}
fn horizon(at:vec2f,p:vec3f,v:vec3f,r2:f32,base:f32,bias:f32)->f32{
 let delta=position(clamp(at,vec2f(0.),vec2f(.999999)))-p;
 let d2=max(dot(delta,delta),1.e-10);
 let h=(dot(delta,v)-bias)*inverseSqrt(d2);
 let t=1.-smoothstep(.082*r2,r2,d2);
 return mix(base,max(base,h),t);
}
fn contacts(uv:vec2f,size:vec2f,p:vec3f,n:vec3f,seed:f32,face:f32)->f32{
 if(cam.finish.x<=0.){return 0.;}
 let view=normalize(-p);
 let nv=clamp(dot(view,n),.01,1.);
 let radius=mix(mix(.085,.245,smoothstep(.55,4.,-p.z)),.024,face);
 let zoom=.5*cam.projection.y*size.y/(-p.z);
 let range=clamp(zoom*radius,3.,.126*size.y);
 let bias=mix(.00053,.000112,face)+.28/zoom;
 var sum=vec2f(0.);
 for(var j=0u;j<3u;j++){
  let angle=1.04719755*(seed+f32(j));
  let dir=vec3f(cos(angle),sin(angle),0.);
  let screen=dir.xy*vec2f(1.,-1.);
  let axis=normalize(dir-view*dot(view,dir));
  let nt=dot(n,axis);
  let inv=inverseSqrt(nv*nv+nt*nt);
  let s=nt*inv;let c=nv*inv;
  let start=vec2f(-s,s);
  var h=start;
  for(var k=0u;k<5u;k++){
   let f=(.51+f32(k)+.53*seed)/5.;
   let step=round((1.+range*f*f)*screen)/size;
   let a=horizon(uv+step,p,view,radius*radius,start.x,bias);
   let b=horizon(uv-step,p,view,radius*radius,start.y,bias);
   // Limit isolated depth peaks on rims, lashes and silhouettes.
   let candidate=vec2f(a,b);
   h=mix(max(h,candidate),candidate,.074);
  }
  let full=integral(start.x,c,s)+integral(start.y,c,-s);
  let available=integral(h.x,c,s)+integral(h.y,c,-s);
  sum+=vec2f(max(0.,full-available),full)/inv;
 }
 return min(mix(.426,.55,face),max(0.,sum.x/max(.01,sum.y))*mix(.756,.952,face));
}
@fragment
fn contact(f:Full)->@location(0) vec4f{
 let size=vec2f(textureDimensions(image));
 let uv=(floor(f.uv*size)+.5)/size;
 let p=position(uv);
 let x=tangent(p,uv,vec2f(1./size.x,0.));
 let y=tangent(p,uv,vec2f(0.,-1./size.y));
 let n=normalize(cross(x,y));
 let depth=-p.z;
 let skin=1.-smoothstep(.028,.77,textureLoad(image,nearPixel(uv),0).a);
 let face=skin*(1.-smoothstep(1.05,2.1,depth));
 let seed=hash(f.clip.xy);
 var basis=vec2f(cos(6.283*seed),sin(6.283*seed));
 let shade=contacts(uv,size,p,n,seed,face);
 var halo=vec2f(0.);
 for(var j=1u;j<=10u;j++){
  basis=turn*basis;
  let t=(f32(j)-.5+.45*seed)/14.;
  let v=basis*vec2f(size.y/size.x,1.);
   let c=clamp(textureSampleLevel(image,linear,f.uv+v*(.001+.067*t*t),0.).rgb,vec3f(0.),vec3f(24.));
   let l=dot(c,lum);
   halo+=c.rb*smoothstep(1.05,2.7,l)/(1.+.8*l);
 }
 return vec4f(depth,shade,halo*.0041);
}
fn surround(uv:vec2f,depth:f32)->vec3f{
 let size=vec2i(textureDimensions(nearField));
 let x=uv*vec2f(size)-.5;
 let ij=vec2i(floor(x));
 let w=fract(x);
 var total=vec4f(0.);
 for(var k=0u;k<4u;k++){
  let step=vec2i(i32(k&1u),i32(k>>1u));
  let sampleAt=clamp(ij+step,vec2i(0),size-vec2i(1));
  let c=textureLoad(nearField,sampleAt,0);
  let wt=mix(1.-w,w,vec2f(step));
  let mass=wt.x*wt.y;
  let weight=mass/(1.+abs(depth-c.x)/(depth*.007+.001));
  total+=vec4f(weight,weight*c.y,mass*c.zw);
 }
 return vec3f(1.-total.y/max(.135,total.x),total.zw);
}
fn detail(uv:vec2f,c:vec3f,amount:f32)->vec3f{
 let n=textureSampleLevel(image,linear,uv,0.,vec2i(0,-1)).rgb;
 let s=textureSampleLevel(image,linear,uv,0.,vec2i(0,1)).rgb;
 let e=textureSampleLevel(image,linear,uv,0.,vec2i(1,0)).rgb;
 let w=textureSampleLevel(image,linear,uv,0.,vec2i(-1,0)).rgb;
 let mean=.25*(n+s+e+w);
 let high=dot(max(max(n,s),max(e,w)),lum);
 let low=dot(min(min(n,s),min(e,w)),lum);
 let cap=1.-smoothstep(.26,.819,(high-low)/(high+low+.035));
 return c+clamp((c-mean)*(cap*amount),-.14*c-.001,.17*c+.0013);
}
@fragment
fn printFrame(f:Full)->@location(0) vec4f{
 let uv=f.uv;
 let d=uv-centre();
 let r2=dot(d,d);
 let shot=textureLoad(image,vec2i(f.clip.xy),0);
 let depth=metres(uv);
 let size=vec2f(textureDimensions(image));
 let focus=cam.scene.x*(.001*length(cam.mount[0].xyz));
 let mm=.0005*size.y*cam.projection.y/depth;
 let skin=(1.-smoothstep(.02,.675,shot.a))*smoothstep(.49,1.66,mm);
 let defocus=max(0.,abs(1.-focus/depth)-.061);
 let blur=min(15.,defocus*.0083*size.y/max(.98,focus*.74))*cam.scene.w*
   smoothstep(.079,.242,abs(depth-focus));
 var c=shot.rgb;
 if(blur<1.6){
  c=detail(uv,c,(1.-smoothstep(.54,1.58,blur))*mix(.302,.318,skin));
 }
 if(blur>.5){
  let seed=hash(f.clip.xy);
  var axis=vec2f(cos(6.283*seed),sin(6.283*seed));
  var weight=1.;var blurred=c;
  for(var j=1u;j<=18u;j++){
   axis=turn*axis;
   let t=(f32(j)-.5+.45*seed)/18.;
   let sampleAt=uv+axis*blur*sqrt(t)/size;
   let amount=smoothstep(depth-.095,depth-.006,metres(sampleAt));
   blurred+=textureSampleLevel(image,linear,sampleAt,0.).rgb*amount;
   weight+=amount;
  }
  c=mix(c,blurred/weight,smoothstep(.5,1.48,blur));
 }
 let field=surround(uv,depth);
 let glow=vec3f(field.y,.49*field.y+.51*field.z,field.z);
 let access=1.-min(.62,(1.-field.x)*cam.finish.x*(1.-.096*skin-.36*smoothstep(1.,6.,blur)));
 let gain=exposure.x*(1.-r2*(.37+.154*r2));
 let result=printHall((c*access+glow)*gain);
 let noise=(hash(f.clip.yx)-.5)*(.0059+.0036*(1.-dot(result,lum)));
 return vec4f(result+noise,1.);
}
`
