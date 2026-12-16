import {reflection} from './environment.js'
import {day} from './daylight.js'
import {common} from './common.js'
import {placement} from './room-model.js'

export const building=common+placement+day+reflection+`
@group(0) @binding(1) var finish:texture_2d<f32>;
@group(0) @binding(2) var linear:sampler;
@group(0) @binding(3) var signs:texture_2d<f32>;
@group(0) @binding(4) var radiance:texture_2d<f32>;
@group(0) @binding(5) var horizon:texture_2d<f32>;
@group(0) @binding(6) var solar:texture_depth_2d;
@group(0) @binding(7) var compare:sampler_comparison;
@group(0) @binding(8) var field:texture_3d<f32>;
struct Input{
 @location(0) p:vec4f,@location(1) n:vec4f,@location(2) uv:vec4f,@location(3) color:vec4f,
}
struct Draw{
 @builtin(position) clip:vec4f,@location(0) w:vec4f,@location(1) n:vec4f,
 @location(2) uv:vec4f,@location(3) color:vec4f,@location(4) distance:f32,
}
@vertex
fn vert(v:Input)->Draw{
 let clip=project(toHead(v.p.xyz));
 return Draw(clip,v.p,v.n,v.uv,v.color,clip.w);
}
@vertex
fn depth(v:Input)->@builtin(position) vec4f{return sunProjection(v.p.xyz);}
fn sat(x:f32)->f32{return clamp(x,0.,1.);}
@fragment
fn frag(f:Draw)->@location(0) vec4f{
 let w=f.w.xyz;let n=normalize(f.n.xyz);
 let layer=i32(round(f.w.w));let kind=i32(round(f.color.w));
 let uv=f.uv.xy;
 let ratio=uv/f.n.w;
 let dx=dpdx(ratio);let dy=dpdy(ratio);
 let signDDX=dpdx(uv);let signDDY=dpdy(uv);
 let width=max(length(signDDX),length(signDDY));
 let mirror=1.-abs(2.*fract(ratio*.5)-1.);
 let chart=vec2f(f32(layer%2),f32(layer/2))*.5+.007+.486*mirror;
 var base=f.color.rgb;
 if(layer==4){
  if(textureSampleGrad(signs,linear,uv,signDDX,signDDY).x<.49){discard;}
 }else if(layer>=0&&layer<=3){
  var dye=textureSampleGrad(finish,linear,chart,dx*.486,dy*.486).rgb;
  if(kind!=0){
   var unit=vec2f(2.119,1.362);
   if(kind==2){unit=vec2f(1.05);}
   if(kind==3){unit=vec2f(.191,.096);}
   let cell=uv/unit;
   let id=floor(cell);
   let variation=fract(52.982*fract(dot(id,vec2f(.207529,.381859))));
   let gap=(.5-abs(fract(cell)-.5))*unit;
   let edge=min(gap.x,gap.y);
   let aa=.00023+width*.51;
   let halfWidth=select(.00215,.00125,kind==3);
   let line=(1.-smoothstep(halfWidth-aa,halfWidth+aa,edge))*min(1.,.026/max(width,.0001));
   dye*=1.+(variation-.5)*select(.073,.375,kind==3);
   if(kind==3){dye=mix(dye*vec3f(1.,.943,.812),vec3f(.104,.132,.124),line);}
   else{dye*=1.-line*.521;}
   if(kind==1){
    let plug=(abs(fract(cell)-.5)-vec2f(.408,.368))*unit;
    let r=length(plug);
    let pit=1.-smoothstep(.0165-aa,.0165+aa,r);
    let inside=1.-smoothstep(.013-aa,.013+aa,r);
    dye*=1.-pit*.51+inside*(.284+.124*clamp(plug.y/.011,-1.,1.));
   }
  }
  base*=dye;
 }
 var fill=vec3f(0.);
 if(f.uv.z>=0.){
  let light=textureSampleLevel(radiance,linear,f.uv.zw,0.).rgb;
  fill=4.*light*light;
 }else{fill=shAt(field,linear,w,n);}
 let bright=directShadow(w,n,solar,compare)*max(0.,dot(n,sunRay));
 let d=toHall(cam.lamp.xyz)-w;
 let r=max(.031,dot(d,d));
 let close=cam.lampColor.rgb*cam.lampColor.w*(.442/r)*max(0.,dot(n,normalize(d)));
 let sun=daylight*bright;
 let bounce=fill*vec3f(1.114,1.136,1.181)*cam.room.z*cam.room.x;
 let energy=bounce+sun*cam.scene.z+close;
 let V=normalize(toHall(actorEye())-w);
 var rough=.796;
 if(layer==1){rough=select(.56,.423,kind==2);}
 if(layer==2){rough=.412;}
 if(layer==3){rough=.237;}
 if(layer<0){rough=select(.386,.27,dot(base,vec3f(.23,.66,.11))>.35);}
 let metal=select(.0,.54,layer<0);
 let face=select(-n,n,dot(n,V)>=0.);
 let gloss=probeSpec(face,V,rough,mix(vec3f(.043),base,metal));
 var outLight=base*energy*(1.-metal)+gloss;
 if(layer==1||layer==2||layer==3){
  let h=normalize(sunRay+V);
  let ndv=max(.001,dot(face,V));
  let ndl=max(.001,dot(face,sunRay));
  let r4=rough*rough*rough*rough;
  let c=dot(h,face);
  let d=1.+c*c*(r4-1.);
  let g=.5/(ndl*sqrt(ndv*ndv*(1.-r4)+r4)+ndv*sqrt(ndl*ndl*(1.-r4)+r4));
  let fresnel=.043+.957*pow(1.-sat(dot(V,h)),5.);
  outLight+=sun*cam.scene.z*fresnel*r4*g/(d*d);
 }
 if(layer==5){outLight+=vec3f(4.55,3.83,2.94)*cam.room.z;}
 let air=1.-exp(-.00000000019*f.distance*f.distance);
 return vec4f(mix(outLight,vec3f(.56,.59,.63),air),1.);
}
struct Full{@builtin(position) clip:vec4f,@location(0) dir:vec3f}
@vertex
fn skyline(@builtin(vertex_index) id:u32)->Full{
 let uv=vec2f(f32((id<<1u)&2u),f32(id&2u));
 let ndc=uv*vec2f(2.,-2.)+vec2f(-1.,1.);
 let d=(ndc-vec2f(cam.toward.w,cam.right.w))/cam.projection.xy;
 let ray=cam.right.xyz*d.x+cam.up.xyz*d.y-cam.toward.xyz;
 return Full(vec4f(ndc,.99999,1.),normalize(headAxes()*ray));
}
fn coast(d:vec3f)->vec3f{
 let lat=asin(clamp(d.y,-.999,.999));
 let lon=atan2(d.z,d.x);
 let uv=vec2f(.5+lon*.315,.517-lat*.91);
 let clouds=textureSampleLevel(horizon,linear,uv,0.).rgb;
 let air=mix(clouds*3.13,vec3f(.69,1.3,2.38),smoothstep(.15,.83,lat));
 let alignment=sat(dot(d,sunRay));
 return air+vec3f(1.,.876,.715)*(pow(alignment,17.)*.593+pow(alignment,534.)*1.35);
}
@fragment
fn sky(f:Full)->@location(0) vec4f{
 let ray=normalize(f.dir);
 if(ray.y<-.002){
  let eye=toHall(actorEye());
  let p=eye+ray*((-1.65-eye.y)/ray.y);
  let slope=vec2f(.046*sin(p.z*3.1+p.x*4.6)+.019*sin(p.x*19.22+p.z*8.15),.041*cos(p.x*4.1-p.z*3.1)+.023*sin(p.z*15.46));
  let n=normalize(vec3f(slope.x,1.,slope.y));
  let wave=reflect(ray,n);
  let reflection=coast(normalize(vec3f(wave.x,abs(wave.y)+.07,wave.z)));
  let fresnel=pow(1.-sat(dot(-ray,n)),4.6);
  let body=vec3f(.067,.234,.281)+vec3f(.03,.08,.102)*slope.x;
  return vec4f(mix(body,reflection,.18+.76*fresnel)*cam.room.z,1.);
 }
 return vec4f(coast(ray)*cam.room.z,1.);
}
`
