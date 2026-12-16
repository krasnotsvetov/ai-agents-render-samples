import {common} from './common.js'
import {lighting} from './lights.js'
export const hairShader=common+lighting+`
struct Fibre {
 center:vec4f, along:u32, base:u32, pigment:u32, kind:u32,
}
@group(0) @binding(1) var<storage,read> fibres:array<Fibre>;
@group(0) @binding(2) var<storage,read> links:array<u32>;
struct Hair{
 @builtin(position) clip:vec4f,@location(0) p:vec3f,@location(1) axis:vec3f,
 @location(2) n:vec3f,@location(3) color:vec3f,@location(4) life:vec4f,
 @location(5) s:f32,
}
fn samplePoint(i:u32,row:u32,view:vec3f,shadow:bool)->Hair{
 let pick=array<u32,6>(0u,2u,3u,0u,3u,1u)[i];
 let a=fibres[links[row]+(pick>>1u)];
 let edge=f32(pick&1u)*2.-1.;
 let rgb=unpack4x8unorm(a.pigment).rgb;
 let axis=unpack4x8unorm(a.along);
 let base=unpack4x8unorm(a.base);
 let tangent=normalize(axis.xyz*2.-1.);
 let n=normalize(base.xyz*2.-1.);
 let q=a.center.xyz;
 let dir=normalize(cross(tangent,view)+vec3f(.000001,0.,0.));
 let minRadius=select(.392/max(.057,cam.region.w),.0,shadow);
 let original=a.center.w;
 let r=max(minRadius,original);
 let p=q+dir*edge*r;
 let coverage=clamp(original/max(.0001,r),0.,1.);
 return Hair(project(p),p,tangent,n,rgb*rgb,vec4f(axis.w,base.w,f32(a.kind),coverage),edge);
}
@vertex
fn vert(@builtin(vertex_index) i:u32,@builtin(instance_index) row:u32)->Hair{
 return samplePoint(i,row,labInverse(cam.toward.xyz),false);
}
@vertex
fn depth(@builtin(vertex_index) i:u32,@builtin(instance_index) row:u32)->@builtin(position) vec4f{
 return sunSpace(samplePoint(i,row,cam.light.xyz,true).p);
}
@vertex
fn localCast(@builtin(vertex_index) i:u32,@builtin(instance_index) row:u32)->@builtin(position) vec4f{
 return lampSpace(samplePoint(i,row,normalize(cam.lamp.xyz-cam.focus.xyz),true).p);
}
@vertex
fn sunCast(@builtin(vertex_index) i:u32,@builtin(instance_index) row:u32)->@builtin(position) vec4f{
 return sunProjection(toHall(samplePoint(i,row,hallRay(sunRay),true).p));
}
@fragment
fn frag(f:Hair)->@location(0) vec4f{
 let p=f.p;let V=normalize(actorEye()-p);let L=cam.light.xyz;
 let t=normalize(f.axis);
 let n=normalize(f.n);
 let k=i32(round(f.life.z));
 let facial=k>1;
 let lo=dot(t,L);let vo=dot(t,V);
 let a=sqrt(max(.004,1.-lo*lo));
 let b=sqrt(max(.004,1.-vo*vo));
 let h=.5*(lo+vo);
 let angle=clamp(dot(L-t*lo,V-t*vo)/max(.001,a*b),-1.,1.);
 let phi=sqrt(max(0.,.5+.5*angle));
 let rough=select(.112,.183,facial)+.04*f.life.y;
 let R=bell((h-.043)/rough);
 let TRT=bell((h+.104)/(rough*1.92));
 let tilt=sat(.51+.49*dot(n,L));
 let local=sunSpace(p+n*.326+L*.141);
 let vis=textureSampleCompareLevel(shadeDepth,comparison,local.xy*vec2f(.5,-.5)+.5,local.z-.0005);
 let direct=vis*(.33+.67*tilt)*cam.room.y;
 let base=f.color*select(.726,.715,facial);
 let root=mix(.66,1.,smoothstep(.04,.62,f.life.x));
 let scattered=base*root*(vec3f(.065,.083,.117)+indirect(p,n)*.76+.846*a*direct+(.19+.26*phi)*TRT*direct);
 let reflected=vec3f(.063,.061,.059)*R*(.23+.72*phi)*direct*select(1.,.51,facial);
 let transmitted=base*pow(1.-phi,2.)*a*.694*vis;
 let bulb=lampAt(p,n,true);
 let incidence=dot(t,bulb.l);
 let highlight=bell((.5*(incidence+vo)-.043)/(rough+.2*bulb.ratio));
 let lamp=bulb.power*(.34+.66*sat(dot(n,bulb.l)))*(base*root*sqrt(max(.004,1.-incidence*incidence))+.044*highlight);
 let sun=hallRay(sunRay);
 let dotT=dot(t,sun);
 let diffuse=sqrt(max(.002,1.-dotT*dotT));
 let warmth=vec3f(1.67,1.31,1.06);
 let skyUV=sunProjection(toHall(p)+worldNormal(n)*.003);
 let bright=textureSampleCompareLevel(windowDepth,comparison,skyUV.xy*vec2f(.5,-.5)+.5,skyUV.z-.00018);
 let rim=bright*warmth*cam.scene.y*cam.scene.z*sat(.28+.72*dot(sun,n))*(base*diffuse+.064*bell((.5*(dotT+vo)-.043)/rough));
 let lit=scattered+reflected+transmitted*cam.room.y+lamp+rim;
 let coverage=sat(f.life.w*select(1.34,1.69,facial))*mix(.94,1.,1.-abs(f.s));
 return vec4f(lit,coverage);
}
`
