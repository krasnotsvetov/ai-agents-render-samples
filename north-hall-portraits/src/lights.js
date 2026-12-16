import {roomLighting} from './radiance.js'
// Light-space millimetres. Keep the shadow bias independent of the
// view FOV. The same geometry is consumed by the eye and the light.
export const lighting=roomLighting+`
@group(0) @binding(10) var shadeDepth:texture_depth_2d;
@group(0) @binding(11) var comparison:sampler_comparison;
@group(0) @binding(14) var windowDepth:texture_depth_2d;
fn solar(p:vec3f,n:vec3f)->f32{
 if(cam.scene.y<.5||cam.scene.z<.0001){return 0.;}
 let clip=sunProjection(toHall(p)+worldNormal(n)*.0076);
 let uv=clip.xy*vec2f(.5,-.5)+.5;
 let uvOffset=vec2f(.000243,.000212);
 var vis=0.;
 for(var i=0u;i<6u;i++){
  let a=f32(i)*2.399963;
  let ofs=vec2f(cos(a),sin(a))*uvOffset*sqrt(.29*f32(i));
  vis+=textureSampleCompareLevel(windowDepth,comparison,uv+ofs,clip.z-.000243);
 }
 return vis*cam.scene.z/6.;
}
// Density is optical depth at the centre of a 1.62 mm lens. The
// lower part of a sun lens transmits a little more incident light.
fn lensTransmittance(y:f32,path:f32)->vec3f{
 let density=cam.lenses.w;
 let strength=-log(max(.027,1.-.973*density));
 let gradient=.73+.52*smoothstep(-20.,17.,y);
 let absorption=vec3f(.016,.01,.015)+strength*gradient*cam.lenses.xyz;
 return exp(-path*absorption);
}
fn sunSpace(p:vec3f)->vec4f{
 let light=cam.light.xyz;
 let x=normalize(cross(vec3f(0,1,0),light));
 let y=cross(light,x);
 let origin=cam.focus.xyz;
 let q=p-origin;
 return vec4f(dot(x,q)/cam.focus.w,dot(y,q)/cam.focus.w,.5-dot(light,q)/(2.66*cam.focus.w),1.);
}
fn visible(p:vec3f,n:vec3f)->f32{
 let cosine=max(0.,dot(n,cam.light.xyz));
 let plane=sunSpace(p+n*(.216-.148*cosine)+.052*cam.light.xyz);
 let xy=plane.xy*vec2f(.5,-.5)+.5;
 if(any(xy<=vec2f(.0007))||any(xy>=vec2f(.9993))){return 1.;}
 let size=vec2i(textureDimensions(shadeDepth));
 let ft=fract(52.982*.000113*dot(p,vec3f(1.31,1.77,.6)))*6.283185;
 let u=normalize(cross(vec3f(0,1,0),cam.light.xyz));
 let v=cross(cam.light.xyz,u);
 let slope=vec2f(dot(n,u),-dot(n,v))/max(.35,cosine);
 var blockers=0.;var gap=0.;
 for(var i=0u;i<13u;i++){
  let a=ft+f32(i)*2.399963;
  let ofs=vec2f(cos(a),sin(a))*(f32(i)*.81);
  let sampleAt=vec2i((xy+ofs/(2.*cam.focus.w))*vec2f(size));
  let occluder=textureLoad(shadeDepth,clamp(sampleAt,vec2i(0),size-vec2i(1)),0);
  let diff=(plane.z-occluder)*(2.66*cam.focus.w)+dot(slope,ofs);
  if(diff>.37){gap+=min(diff,36.);blockers+=1.;}
 }
 let spread=clamp(.164+cam.room.w*gap/max(1.,blockers),cam.focus.w*.00121,14.);
 var energy=0.;
 let count=select(8u,24u,spread>.57);
 for(var i=0u;i<count;i++){
  let a=ft+2.399963*f32(i);
  let ofs=vec2f(cos(a),sin(a))*spread*sqrt((.31+f32(i))/f32(count));
  energy+=textureSampleCompareLevel(shadeDepth,comparison,xy+ofs/(2.*cam.focus.w),plane.z+(dot(slope,ofs)-.062)/(2.66*cam.focus.w));
 }
 return energy/f32(count);
}
fn sat(t:f32)->f32{return clamp(t,0.,1.);}
fn gloss(n:vec3f,v:vec3f,l:vec3f,r:f32,f0:f32)->f32{
 let h=normalize(v+l);
 let ndh=sat(dot(n,h));let ndv=sat(dot(n,v));let ndl=sat(dot(n,l));
 let a=max(.008,r*r*r*r);
 let width=1.+ndh*ndh*(a-1.);
 let D=a/(3.141593*width*width);
 let Vis=.5/max(.001,ndl*sqrt(ndv*ndv*(1.-a)+a)+ndv*sqrt(ndl*ndl*(1.-a)+a));
 let F=f0+(1.-f0)*pow(1.-sat(dot(v,h)),5.);
 return F*Vis*D*ndl;
}
fn rgb(c:vec3f)->vec3f{
 let positive=max(vec3f(0.),c*.883);
 let shoulder=max(positive-.73,vec3f(0.));
 let film=min(vec3f(.73),positive)+.27*(1.-exp(-shoulder/.27));
 return mix(12.92*film,1.055*pow(film,vec3f(1./2.4))-.055,step(vec3f(.0031308),film));
}
fn hash(p:vec2f)->f32{
 var t=fract(vec3f(p.xyx)*vec3f(.1031,.103,.0973));
 t+=dot(t,t.yzx+33.33);
 return fract((t.x+t.y)*t.z);
}
fn noise(p:vec2f)->f32{
 let i=floor(p);let f=fract(p);let s=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2f(1,0)),s.x),mix(hash(i+vec2f(0,1)),hash(i+vec2f(1,1)),s.x),s.y)-.5;
}
// A spherical local emitter seen through its own perspective shadow map.
// The depth equation below is z_clip=z-24, w_clip=z, in millimetres.
@group(0) @binding(13) var localDepth:texture_depth_2d;
fn lampLens()->f32{
 let centerDistance=distance(cam.lamp.xyz,cam.focus.xyz);
 return clamp(1.34*cam.focus.w/max(135.,centerDistance),.206,2.4);
}
fn lampAxes()->mat3x3f{
 let d=normalize(cam.lamp.xyz-cam.focus.xyz);
 let u=normalize(cross(vec3f(0.,1.,0.),d));
 return mat3x3f(u,cross(d,u),d);
}
fn lampSpace(p:vec3f)->vec4f{
 let q=(p-cam.lamp.xyz)*lampAxes();
 return vec4f(q.xy/lampLens(),-q.z-24.,-q.z);
}
fn nearLight(p:vec3f)->vec3f{return normalize(cam.lamp.xyz-p);}
fn lampTest(p:vec3f,n:vec3f,quick:bool)->f32{
 let l=nearLight(p);
 let nl=sat(dot(n,l));
 let shift=mix(.157,.679,smoothstep(220.,920.,cam.focus.w));
 let world=p+shift*((1.-.49*nl)*n+.33*l);
 let q=lampSpace(world);
 let uv=q.xy/q.w*vec2f(.5,-.5)+.5;
 if(q.w<=24.||any(uv<vec2f(.002))||any(uv>vec2f(.998))){return 1.;}
 if(quick){
  return textureSampleCompareLevel(localDepth,comparison,uv,q.z/q.w);
 }
 let size=vec2i(textureDimensions(localDepth));
 let mm=2.*lampLens()*q.w;
 let turn=.019*dot(p,vec3f(.17,.61,.45));
 let slope=(n*lampAxes()).xy*vec2f(1.,-1.)/max(.31,dot(n,(cam.lamp.xyz-world)/q.w));
 let radius=cam.lamp.w;
 var gap=0.;var tally=0.;
 for(var i=0u;i<10u;i++){
  let a=turn+f32(i)*2.399963;
  let ofs=vec2f(cos(a),sin(a))*(f32(i)*.83);
  let sampleAt=vec2i((uv+ofs/mm)*vec2f(size));
  let raw=textureLoad(localDepth,clamp(sampleAt,vec2i(0),size-vec2i(1)),0);
  let sampleZ=24./max(.001,1.-raw);
  let delta=q.w+dot(slope,ofs)-sampleZ;
  if(delta>.28&&raw<1.){gap+=min(63.,delta);tally+=1.;}
 }
 let contact=gap/max(tally,1.);
 let spread=clamp(radius*contact/max(50.,q.w-contact),mm/f32(size.x)*1.12,17.);
 let count=select(6u,22u,spread>.68);
 var sum=0.;
 for(var i=0u;i<count;i++){
  let a=turn+f32(i)*2.399963;
  let ofs=vec2f(cos(a),sin(a))*spread*sqrt((f32(i)+.33)/f32(count));
  let z=q.w+dot(slope,ofs)-.057;
  sum+=textureSampleCompareLevel(localDepth,comparison,uv+ofs/mm,1.-24./max(24.,z));
 }
 return sum/f32(count);
}
struct LampSample{l:vec3f, power:vec3f, ratio:f32}
fn lampAt(p:vec3f,n:vec3f,quick:bool)->LampSample{
 let delta=cam.lamp.xyz-p;
 let range2=max(64.,dot(delta,delta));
 let dir=delta*inverseSqrt(range2);
 var visibility=0.;
 if(cam.lampColor.w>.0001){visibility=lampTest(p,n,quick);}
 let R=cam.lamp.w;
 let attenuation=444000./(range2+R*R);
 return LampSample(dir,cam.lampColor.rgb*(cam.lampColor.w*attenuation*visibility),R*inverseSqrt(range2));
}
fn lampDiffuse(n:vec3f,lamp:LampSample,skin:bool)->vec3f{
 let wrap=select(vec3f(.043),vec3f(.261,.155,.091),skin);
 return lamp.power*max(vec3f(0.),dot(n,lamp.l)+wrap)/(1.+wrap);
}
fn lampGloss(n:vec3f,V:vec3f,lamp:LampSample,r:f32,f0:f32)->vec3f{
 let v=reflect(-V,n);
 let off=v*max(0.,dot(v,lamp.l))-lamp.l;
 let closest=normalize(lamp.l+off*sat(lamp.ratio/max(length(off),.001)));
 let norm=r*r/(r*r+lamp.ratio*.5);
 return lamp.power*(norm*norm*gloss(n,V,closest,r,f0));
}
// The glass is a transparent caster. Sample its own depths along the
// key and point-light rays. The metal rim remains in the opaque maps.
@group(0) @binding(25) var lensDepth:texture_depth_2d_array;
fn throughLens(p:vec3f,light:i32)->vec3f{
 if(cam.lenses.w<=.001||p.y>38.||p.y< -78.||p.z<4.){return vec3f(1.);}
 let local=light==1;
 let l=select(cam.light.xyz,nearLight(p),local);
 if(l.z<.02){return vec3f(1.);}
 let q=select(sunSpace(p),lampSpace(p),local);
 let uv=q.xy/q.w*vec2f(.5,-.5)+.5;
 if(any(uv<vec2f(.01))||any(uv>vec2f(.99))){return vec3f(1.);}
 let center=select(108.,100.5,cam.finish.z>1.5);
 let extent=max(0.,center-p.z)/max(.21,l.z);
 let hit=p+l*extent;
 let radius=select(cam.room.w,cam.lamp.w/max(q.w,100.),local);
 let mapWidth=select(2.*cam.focus.w,2.*q.w*lampLens(),local);
 let spread=clamp(extent*radius,.55,13.)/mapWidth;
 var access=0.;
 for(var i=0u;i<12u;i++){
  let a=2.399963*f32(i);
  let ofs=vec2f(cos(a),sin(a))*spread*sqrt((.32+f32(i))/12.);
  access+=textureSampleCompareLevel(lensDepth,comparison,uv+ofs,light,q.z/q.w);
 }
 let path=1./max(.65,l.z+.005*hit.x*l.x);
 return mix(lensTransmittance(hit.y,path),vec3f(1.),access/12.);
}
fn filteredLamp(p:vec3f,s:LampSample)->LampSample{
 if(cam.lenses.w<=.001||cam.lampColor.w<=.0001){return s;}
 return LampSample(s.l,s.power*throughLens(p,1),s.ratio);
}
fn softLight(p:vec3f,n:vec3f,l:vec3f,access:f32,ao:f32,filterRGB:vec3f)->vec3f{
 let warm=vec3f(1.019,1.004,1.059);
 let wrap=vec3f(.31,.185,.126);
 let x=dot(n,l);
 let key=max(vec3f(0.),vec3f(x)+wrap)/(1.+wrap);
 let sky=vec3f(.076,.077,.082)*(.94+.47*n.y+.07*n.z)*cam.room.z;
 let bounce=indirect(p,n);
 let sunlight=solar(p,n)*max(0.,dot(n,hallRay(sunRay)));
 return (sky+bounce)*(.19+.81*ao)+filterRGB*warm*key*(.487*access+.017)*cam.room.y*(.61+.39*ao)
   +vec3f(1.511,1.203,.947)*sunlight;
}
`
