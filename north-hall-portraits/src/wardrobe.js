import {microgeometry} from './complexion.js'
import {patches} from './pattern.js'
import {clothMap} from './fabric.js'
import {common} from './common.js'
import {lighting} from './lights.js'
import {reflection} from './environment.js'
import {day} from './daylight.js'

// All surface measurements use the game charts. Denim charts are in
// atlas UV, sewn patterns in millimetres, world and contact in metres.
export const wardrobe=common+lighting+day+reflection+microgeometry+clothMap+`
@group(0) @binding(1) var clothSampler:sampler;
@group(0) @binding(2) var field:texture_3d<f32>;
@group(0) @binding(3) var textile:texture_2d_array<f32>;
struct Input{
 @location(0) w:vec3f,@location(1) n:vec4f,@location(2) uv:vec2f,
 @location(3) dye:vec4f,@location(4) mat:vec4f,@location(5) aux:vec4f,
}
struct Draw{
 @builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) n:vec4f,
 @location(2) uv:vec2f,@location(3) dye:vec4f,@location(4) mat:vec4f,
 @location(5) aux:vec4f,@location(6) z:f32,@location(7) local:vec4f,
}
fn draped(p:vec3f)->vec3f{
 let local=p*1000.;
 return boundPoint(local);
}
fn projectClothing(v:Input)->Draw{
 let coord=draped(v.w);let clip=project(coord);
 return Draw(clip,toHall(coord),vec4f(worldNormal(boundNormal(v.w*1000.,v.n.xyz)),v.n.w),v.uv,vec4f(v.dye.rgb*v.dye.rgb,v.dye.w),v.mat,v.aux,clip.w,vec4f(v.w*1000.,1.));
}
@vertex fn vert(v:Input)->Draw{return projectClothing(v);}
`+patches+`
@vertex
fn sunCast(v:Input)->@builtin(position) vec4f{return sunProjection(toHall(draped(v.w)));}
@vertex
fn lamp(v:Input)->@builtin(position) vec4f{return lampSpace(draped(v.w));}
fn luminance(c:vec3f)->f32{return dot(c,vec3f(.23,.66,.11));}
fn yarn(pos:f32,thick:f32,period:f32,pixel:f32)->f32{
 let d=abs(fract(pos/period+.5)-.5)*period;
 let aa=.584*pixel+.037;
 let line=1.-smoothstep(thick*.5-aa,thick*.5+aa,d);
 return mix(line,thick/period,smoothstep(.204*period,.671*period,aa));
}
fn loom(f:Draw,k:u32,dx:vec2f,dy:vec2f,mm:vec2f)->vec4f{
 let uv=f.uv;
 let roll=uv/139.746;
 let cell=.5-abs(fract(roll*.5)-.5);
 let tx=.477/139.746;
 let cotton=textureSampleGrad(textile,clothSampler,.511+cell*.954,0,tx*dx,tx*dy).rgb;
 var flax=clamp(dot(cotton,vec3f(.21,.663,.127))/.731,.42,1.35);
 let clarity=1.-smoothstep(.132,.706,length(mm));
 let warp=.57*sin(uv.x*15.65+.74*sin(uv.y*4.29));
 let weft=.52*cos(uv.y*19.56-.55*warp);
 var cord=(warp+weft+.241*sin(uv.y*11.54+uv.x*14.37))*clarity;
 var dye=f.dye.rgb;
 if(k==30u){
  let band=yarn(uv.x+.017*cord,1.75,3.58,mm.x);
  dye=mix(dye,vec3f(.162,.332,.51),band*(.973-.125*clarity*abs(weft)));
 }else if(k==28u){
  let band=yarn(uv.y+2.17,11.2,31.2,mm.y)*(1.-smoothstep(414.,425.,uv.y));
  dye=mix(dye,vec3f(.01298,.03071,.06848),band);
  flax*=1.-.086*yarn(uv.x,.472,1.08,mm.x);
 }else if(k==29u){
  let a=yarn(uv.x,7.37,14.75,mm.x);let b=yarn(uv.y,7.37,14.75,mm.y);
  let warp=.5+.36*clarity*sin(uv.y*16.19+uv.x*15.3);
  dye=mix(dye,vec3f(.0307,.112,.0762),mix(a,b,warp));
 }else if(k==27u){
  dye*=textureSampleGrad(textile,clothSampler,uv/426.+vec2f(.342,.54),2,dx/426.,dy/426.).rgb;
 }else if(k==13u){
  let band=yarn(uv.x+.017*cord,1.09,8.14,mm.x);
  let slub=yarn(uv.x-.788,.123,8.14,mm.x);
  dye=mix(dye,vec3f(.33245,.064803,.057805),band*(.973-.125*clarity*abs(weft)));
  dye*=1.-.21*slub;
 }else if(k==14u){
  let print=textureSampleGrad(textile,clothSampler,uv/select(489.,438.,cam.finish.z>1.5)+vec2f(.342,.54),1,dx/438.,dy/438.).rgb;
  dye*=print;
  if(cam.finish.z>1.5){
   let variant=u32(round(cam.cloth.z));
   if(variant==1u){dye=vec3f(.043,.106,.129)*(1.+.139*cord);}
   if(variant==2u){
    let fleck=yarn(uv.x,1.21,6.21,mm.x);
    dye=mix(vec3f(.761,.67,.532),vec3f(.304,.176,.09),fleck*.71);
   }
   if(variant==3u){dye=textureSampleGrad(textile,clothSampler,uv/456.+vec2f(.32,.54),2,dx/456.,dy/456.).rgb;}
  }
 }else if(k==12u||k==17u){
  let ridge=yarn(uv.x,.946,2.14,mm.x);
  flax*=1.-.208*ridge;
  cord+=ridge*(1.-smoothstep(.57,2.,length(mm)));
  if(k==17u){
   let d=min(abs(uv.y-10.5),abs(uv.y-19.5));
   let stripe=1.-smoothstep(2.4-mm.y-.123,2.4+mm.y+.123,d);
   dye=mix(dye,vec3f(.063,.088,.131),stripe);
  }
 }else if(k==15u){
  let line=yarn(uv.x+.18*sin(uv.y*.07),.671,1.52,mm.x);
  let tooth=yarn(uv.y-uv.x*.459,.661,1.61,mm.y);
  flax*=1.-.19*(line+tooth)*clarity;
  cord+=(line+tooth)*clarity;
 }else if(k==16u||k==26u){
  let washPhase=.5-abs(fract(roll*.76)-.5);
  let fill=textureSampleGrad(textile,clothSampler,.013+washPhase*.948,0,tx*1.52*dx,tx*1.52*dy).rgb;
  let fade=clamp(luminance(fill)/.121,.54,1.66);
  let gleam=.882+.167*yarn(uv.x+uv.y*.611,.34,.99,mm.x);
  dye*=clamp(.612+1.42*luminance(fill)+.192*fade,.664,1.376)*mix(1.,gleam,clarity);
 }
 let seam=min(abs(f.aux.x),abs(f.aux.z));
 let along=select(f.aux.w,f.aux.y,abs(f.aux.x)<abs(f.aux.z));
 let join=bell(seam/1.26);
 let sewing=(bell((seam-1.6)/.215)+bell((seam-5.3)/.19))*
  (1.-smoothstep(.43,1.38,length(mm)))*(.66+.34*cos(along*1.945));
 var result=dye*(.48+.52*flax+.069*cord)*(1.-.21*join);
 let spun=k==12u||k==25u;
 let cordColor=select(mix(dye,vec3f(.71,.591,.48),.43),dye*1.36+vec3f(.005),spun);
 result=mix(result,cordColor,.67*sewing);
 return vec4f(result,(.317*(flax-1.)+.061*cord-.52*join+.314*sewing)*f.mat.z);
}
@fragment
fn shade(f:Draw)->@location(0) vec4f{
 let k=u32(round(f.dye.w*255.));
 let w=f.w;
 let dx=dpdx(f.uv);let dy=dpdy(f.uv);let mm=abs(dx)+abs(dy);
 let ex=dpdx(w);let ey=dpdy(w);
 let localX=dpdx(f.local.xyz);let localY=dpdy(f.local.xyz);
 let auxX=dpdx(f.aux);let auxY=dpdy(f.aux);
 let px=max(length(ex),length(ey))*1000.;
 let V=normalize(toHall(actorEye())-w);
 let initial=normalize(f.n.xyz);
 var n=select(-initial,initial,dot(initial,V)>0.);
 let isSkin=k==2u;
 let woven=isWoven(k);
 let gray=woven&&cam.cloth.x>.5;
 let bodyOnly=gray&&(cam.cloth.x<1.5||cam.cloth.x>2.5);
 var fibreSlope=vec2f(0.);
 var skinSlope=vec2f(0.);
 var filament=0.;
 var occlusion=1.;
 var albedo=f.dye.rgb;
 var height=0.;
 var rr=f.mat.x;
 let metal=select(f.mat.y,0.,isSkin);
 let alpha=clamp(f.n.w,.03,1.);
 if(woven){
  let cloth=loom(f,k,dx,dy,mm);
  albedo=cloth.rgb;
  height=cloth.w*.00043;
 }else if(isSkin){
  albedo=select(vec3f(.519,.242,.159),vec3f(.236,.085,.044),cam.finish.z>1.5);
  let s=f.local.xyz;
  let ns=normalize(cross(localX,localY));
  let cells=folliclesAt(s,ns,zoneAt(s,0.),px);
  let nn=ns*ns*ns*ns;
  let tone=mottled(s,nn/max(.0001,dot(nn,vec3f(1.))));
  let rings=neckDetail(s);
  let oil=.189*cam.material.z+.316*cam.material.w;
  let micro=cam.finish.y*cam.material.x;
  rr=clamp(.565-.162*oil+.095*tone.y+.17*cells.absorption,.306,.77);
  let mottling=vec3f(.129,.166,.14)*tone.x+vec3f(.043,-.092,-.069)*tone.y;
  albedo*=vec3f(.988,.963,.95)*(1.+1.16*mottling-rings.y)*(1.-micro*(.821*cells.absorption+.349*tone.z));
  let grain=noise(s.zy*.53+.193*s.x)*.028+noise(s.xy*.782-.277*s.z)*.021;
  height=.001*cam.material.x*(grain+rings.x);
  skinSlope=micro*vec2f(dot(cells.slope,localX),dot(cells.slope,localY));
 }else if(k==19u){
  let pitch=max(.0004,f.aux.x);
  let stitch=smoothstep(.04,.31,abs(fract(f.uv.x/pitch+.5)-.5));
  let amount=mix(stitch,.74,smoothstep(.21,.57,mm.x/pitch));
  albedo*=.49+.71*amount;height=.00019*amount;
 }
 if(woven){
  let layer=weaveLayer(k);
  let stitchUV=patternUV(k,f.uv,f.aux);
  let pitch=yarnTile(layer);
  let vs=chartScale(k);
  let u=stitchUV/pitch;
  let warp=textureSampleGrad(weave,clothSampler,u,layer,dx*vs/pitch,dy*vs/pitch);
  let detail=1.-smoothstep(.28,1.14,px);
  let yarn=warp.b-.5;
  let seam=seamRelief(k,f.aux);
  let fuzz=warp.a-.5;
  let j=select(1.,.817,k==9u);
  let stitch=seam.y*(1.-smoothstep(.19,.97,px));
  filament=detail*(fuzz+.63*yarn);
  fibreSlope=(warp.rg-.5)*2.5*vs*.739*j*detail;
  occlusion=clamp(1.+detail*(.48*yarn+.139*fuzz),.67,1.108);
  height=height*.24+.001*seam.x*(1.-smoothstep(.74,3.8,px));
  rr=clamp(rr-.135-.18*filament-.31*stitch,.438,.849);
  albedo*=1.+.129*filament+.054*detail*yarn;
  albedo=mix(albedo,albedo*1.41+vec3f(.0073,.0067,.006),min(1.,stitch*2.9));
  if(gray){albedo=vec3f(.42);rr=.754;}
  if(bodyOnly){occlusion=1.;fibreSlope=vec2f(0.);height=0.;filament=0.;}
 }
 let ta=cross(ey,n);let tb=cross(n,ex);
 let determinant=dot(ta,ex);
 let delta=vec2f(dpdx(height),dpdy(height))+.001*(skinSlope+vec2f(dot(dx,fibreSlope),dot(dy,fibreSlope)));
 let grad=sign(determinant)*(ta*delta.x+tb*delta.y)/max(1.e-11,abs(determinant));
 n=normalize(n-grad/max(1.,length(grad)*select(2.12,1.23,woven)));
 let geom=normalize(cross(ex,ey));
 if(bodyOnly){n=select(geom,-geom,dot(geom,V)<0.);}
 let l=normalize(vec3f(5.49,3.98,clamp(w.z*.47,-5.7,6.1))-w);
 let wall=normalize(vec3f(-5.41,3.06,clamp(w.z*.29,-4.88,5.))-w);
 let pane=sat(.146+.854*dot(n,l));
 let plaster=sat(.214+.786*dot(n,wall));
 var ambient=shAt(field,clothSampler,w,n);
 let penumbra=1.-.682*smoothstep(.238,1.02,luminance(ambient));
 let sky=vec3f(.243,.28,.325)*pane+vec3f(.098,.083,.074)*plaster+
    vec3f(.017,.021,.029)*(.55+.45*n.y)+vec3f(.089,.059,.038)*sat(.12-.88*n.y);
 ambient=ambient*(.72+.294*pane+.067*plaster)+sky*penumbra*.823;
 if(isSkin){
  // The neck faces away from the aperture and is occluded by the chin.
  let p=f.local.xyz;
  let neck=(1.-smoothstep(-132.,-82.,p.y))*(smoothstep(-216.,-173.,p.y))*smoothstep(-51.,34.,p.z);
  ambient*=mix(1.,.61,neck);
  ambient+=vec3f(.041,.032,.029)*sat(.224-.776*n.y);
 }
 let room=ambient*vec3f(1.114,1.136,1.181)*cam.room.z*cam.room.x;
 let direct=directShadow(w,n,windowDepth,comparison)*cam.scene.z;
 let bulb=lampAt(toHead(w),hallRay(n),true);
 let ndl=dot(n,sunRay);
 let sun=daylight*direct;
 let wrap=select(vec3f(0.),vec3f(.14,.08,.046),isSkin);
 let illumination=room*(.12+.88*alpha)+sun*max(vec3f(0.),ndl+wrap)/(1.+wrap)+lampDiffuse(hallRay(n),bulb,isSkin);
 let reflection=reflect(-V,n);
 let shine=sat(dot(reflection,l));let opposite=sat(dot(reflection,wall));
 let rough=clamp(rr,.114,.94);
 let grazing=pow(1.-sat(dot(V,n)),4.);
 let spec=gloss(n,V,sunRay,rough,.04)*3.141592*sun+lampGloss(hallRay(n),hallRay(V),bulb,rough,.04);
 let fresnel=mix(vec3f(.04),albedo,metal);
 let paneEnergy=pow(shine,8.2)+.55*pow(opposite,12.);
 let veil=pow(shine,2.4)+.393*pow(opposite,2.6);
 let window=vec3f(.916,.951,1.016)*(.0162*paneEnergy+.0103*veil)*(.68+.33*direct)*(.6+.88*(1.-smoothstep(.31,.72,rough)));
 // Dense brushed twill and combed cotton scatter the pane reflection.
 let cottonSpec=select(1.,mix(.293,.682,smoothstep(.023,.41,luminance(albedo))),woven);
 var color=albedo*(1.-metal)*illumination+spec*fresnel*(select(25.,8.,isSkin)*cottonSpec);
 {
  let reflected=probeSpec(n,V,rough,fresnel);
  color+=reflected*cottonSpec*(.22+.78*alpha)*select(.843,.537,isSkin);
 }
 color+=window*cottonSpec*cam.room.z*(1.+1.47*grazing)*(.26+.74*alpha)*select(.346,.394,isSkin);
 if((k>=9u&&k<=17u)||k>=25u){
  color+=select(1.,.75,woven)*mix(vec3f(.017,.018,.021),sqrt(albedo)*.13,.37)*grazing*(.68+.46*direct)*cam.room.z;
 }
 if(woven){
  // Fuzzy yarns brighten at grazing angles while the valleys remain in
  // partial shadow. Roughness, pore depth and dye are independent.
  let edge=pow(1.-sat(dot(V,n)),2.42);
  let glint=pow(sat(dot(normalize(V+l),n)),3.);
  let soft=room*(.047+.145*edge)+sun*sat(.28+.72*ndl)*(.008+.109*edge);
  color+=soft*(.027+sqrt(albedo)*.225)*(.5+.5*alpha)*(1.+.34*filament+.117*glint);
  color*=occlusion;
  if(bodyOnly){
   let headN=hallRay(n);
   color=albedo*(.112*room+.14*cam.room.z+sun*max(0.,ndl)+lampDiffuse(headN,bulb,false));
  }
 }
 return vec4f(color,1.);
}
`
