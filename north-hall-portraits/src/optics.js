import {strandFrame} from './motion.js'
import {common} from './common.js'
import {reflection} from './environment.js'
import {lighting} from './lights.js'
export const objectShader=common+lighting+reflection+`
@group(0) @binding(1) var irisMap:texture_2d<f32>;
@group(0) @binding(2) var linear:sampler;
struct Vertex {
 @location(0) p:vec3f,@location(1) n:vec3f,@location(2) uv:vec2f,@location(3) tint:vec4f,
}
struct Draw {
 @builtin(position) clip:vec4f,@location(0) p:vec3f,@location(1) n:vec3f,
 @location(2) uv:vec2f,@location(3) tint:vec4f,
}
@group(0) @binding(3) var<storage,read> linkage:array<vec4f>;
${strandFrame}
fn tie(v:Vertex)->bool{let clasp=abs(v.tint.w-6.)<.1&&v.p.z< -77. && v.p.y< -145.;return linkage[0].w>0. && (clasp||abs(v.tint.w-13.)<.1);}
fn solidPos(v:Vertex)->vec3f{return select(v.p,plait(v.p,linkage[0]),tie(v));}
@vertex
fn vert(v:Vertex)->Draw{
 let p=solidPos(v);
 let n=select(v.n,swing(v.n,linkage[0].xyz),tie(v));
 return Draw(project(p),p,n,v.uv,v.tint);
}
@vertex
fn sunCast(v:Vertex)->@builtin(position) vec4f{return sunProjection(toHall(solidPos(v)));}
@vertex
fn depth(v:Vertex)->@builtin(position) vec4f{return sunSpace(solidPos(v));}
@vertex
fn localCast(v:Vertex)->@builtin(position) vec4f{return lampSpace(solidPos(v));}
// Refraction through a 7.92 mm anterior corneal dome. The aperture and
// the tear line use the two lids of the actual neutral opening.
fn eye(f:Draw,V:vec3f,L:vec3f,access:f32,bulb:LampSample)->vec3f{
 let side=f.tint.z;
 let q=f.uv+vec2f(.094*side,.419);
 let a=select(cam.gaze.xy,cam.gaze.zw,side>0.)/11.138;
 let axis=vec3f(a,sqrt(1.-dot(a,a)));
 let pole=vec3f(q,sqrt(max(.01,13.12*13.12-dot(q,q))));
 let vec=pole-5.2*axis;
 let tau=vec-dot(vec,V)*V;
 let edge=7.92*7.92-dot(tau,tau);
 let entry=tau+sqrt(max(.001,edge))*V;
 let ray=normalize(entry);
 let inside=refract(-V,ray,1./1.336);
 let depth=dot(entry,axis)-4.956;
 let hit=entry+inside*clamp(depth/max(.08,-dot(inside,axis)),-.38,8.);
 let point=hit.xy-a*(hit.z+dot(hit.xy,a)/(1.+axis.z));
 let r=length(point)/select(6.91,7.18,cam.finish.z>1.5);
 let angle=atan2(point.y,point.x+.00001);
 let pupil=select(.348,.398,cam.finish.z>1.5)+.0047*sin(11.*angle+.7*side)+.0041*sin(27.*angle);
 let radial=sat((r-pupil)/(1.-pupil));
 let cycle=side*.203;
 let rotated=mat2x2f(cos(cycle),sin(cycle),-sin(cycle),cos(cycle))*point;
 let st=vec2f(.5)+rotated/max(length(point),.01)*vec2f(.477,-.477)*mix(.343,.994,radial);
 let irisPigment=textureSampleLevel(irisMap,linear,st,0.).rgb;
 let limbus=smoothstep(.848,1.036,r);
 let aperture=smoothstep(pupil-.049,pupil+.061,r);
 let caustic=.775+.341*(1.-smoothstep(-5.4,3.,point.y));
 var iris=irisPigment*vec3f(1.38,1.24,.963)*caustic;
 iris=mix(iris,vec3f(dot(iris,vec3f(.281,.56,.159))),.316);
 iris=mix(iris,vec3f(.029,.023,.019),limbus*.517);
 iris=mix(mix(vec3f(.043,.031,.021),iris,.891),vec3f(.0033,.0021,.0023),1.-aperture);
 iris+=vec3f(.013,.011,.008)*(.63+.21*(1.-aperture));
 let s=vec2f(f.uv.x*side,f.uv.y);
 let fringe=smoothstep(6.41,16.3,abs(s.x));
 let duct=smoothstep(10.32,12.93,-s.x-.287*s.y);
 let vessel=s.y-.08*s.x+.56*sin(.941*s.x+.457*s.y)+.11*sin(s.x*2.7+.3);
 let blood=sat(.032+.294*fringe+.52*duct+.14*bell(vessel/.108)*fringe+.056*noise(f.uv*1.38));
 let white=mix(vec3f(.377,.342,.314),vec3f(.307,.153,.127),blood);
 let high=f.tint.x-s.y;let low=s.y-f.tint.y;
 let lid=(.186+.814*smoothstep(-.16,6.6,high))*(.712+.288*smoothstep(-.22,1.86,low));
 let colored=smoothstep(-.56,.12,depth)*smoothstep(.0,1.96,edge)*(1.-smoothstep(.916,1.09,r));
 let n=normalize(mix(f.n,ray,.72*colored));
 let ambient=indirect(f.p,n)*1.21+vec3f(.077,.086,.099)*cam.room.z;
 let light=ambient+.678*sat(dot(n,L))*cam.room.y*mix(.44,1.,access)+lampDiffuse(n,bulb,false)*.88;
 let base=mix(white,iris,colored)*light*lid*(1.-.4*fringe);
 let reflectivity=reflect(-V,ray);
 let delta=reflectivity-L;
 let window=bell(length(delta)/.158);
 let pane=smoothstep(.24,.76,reflectivity.y)*(.35+.65*max(0.,reflectivity.x*side));
 let broad=normalize(vec3f(-.311,.392,1.));
 let returnRay=reflectivity-broad;
 let panel=length(returnRay*vec3f(.79,1.13,.77));
 let split=smoothstep(.002,.047,abs(returnRay.x-.061));
 let sheen=(1.-smoothstep(.059,.174,panel))*(.63+.37*split);
 let spot=bell(length(returnRay-vec3f(.235,-.041,.033))/.066);
 let glitter=(1.45*sheen+.199*spot+.039*pane+.038*bell(panel/.39))*cam.room.z+.687*window*access*cam.room.y;
 let patchHit=1.-smoothstep(.46*bulb.ratio,bulb.ratio+.055,length(reflectivity-bulb.l));
 let catchLight=patchHit*bulb.power*1.65;
 let line=bell((low-.183)/.26)*(1.-duct);
 let wet=.107*line*pow(.5+.5*cos(s.x*1.09+1.34*V.x),3.);
 let rim=mix(base,vec3f(.32,.132,.107),duct*.79);
 let c=rim+light*(vec3f(.004,.004,.005)+vec3f(.012,.009,.006)*colored*aperture)+catchLight*.63;
 return c+vec3f(.92,.983,1.062)*(wet+glitter*smoothstep(-.1,1.21,high));
}
// The last pair in the aperture array gives the width of the smile
// and the jaw weight. The other 13 pairs track both moving lip edges.
fn mouthEdge(i:u32)->vec2f{
 let v=cam.aperture[i/2u];
 return select(v.xy,v.zw,i%2u==1u);
}
fn enamel(f:Draw,V:vec3f,n:vec3f,diffuse:vec3f,spec:vec3f)->vec3f{
 let x=f.uv.x;
 let t=clamp(6.+6.*x/max(.5,cam.aperture[6].z),0.,11.999);
 let i=u32(t);let rim=mix(mouthEdge(i),mouthEdge(i+1u),fract(t));
 let gap=vec2f(rim.x-f.p.y,f.p.y-rim.y);
 let lower=step(7.5,f.tint.z);
 let depth=6.9+3.54*lower+.00564*x*x;
 let exposure=max(0.,dot(atan(gap/depth),vec2f(.553,.339)));
 let side=f.tint.z-8.*lower;
 let corners=(1.-.613*smoothstep(5.,22.,abs(x)))*(1.-.56*smoothstep(2.,5.,side));
 let lipShade=.68+.32*smoothstep(-.46,2.18,gap.x);
 let y=f.uv.y;
 let front=smoothstep(-.23,.86,f.tint.y);
 let ridges=sin(9.43*f.tint.x+.68*sin(x))*sin(3.14*y);
 let facing=.625+.34*front+.058*f.tint.x+.033*ridges;
 let edge=1.-.41*smoothstep(.71,1.04,abs(f.tint.x));
 let translucent=1.-smoothstep(.0,.19,y);
 let margin=1.-.151*(1.-smoothstep(.032,.174,abs(y-.091)))-.129*translucent;
 let tint=mix(vec3f(.824,.73,.604),vec3f(.685,.672,.648),translucent);
 let lowerBounce=mix(vec3f(1.),vec3f(.826,.498,.378),lower*smoothstep(.65,3.8,side));
 let light=.189*cam.room.x+min(vec3f(.448),diffuse*.492);
 let energy=(.049+3.784*exposure)*corners*lipShade;
 let wet=pow(sat(dot(n,normalize(V+vec3f(.596,.53,.74)))),31.)*front;
 let glint=(min(spec,vec3f(.065))+.089*wet)*(1.-smoothstep(.055,.327,abs(y-.354)));
 return energy*(light*tint*lowerBounce*facing*edge*margin*(1.-.49*smoothstep(.12,.79,y))+glint);
}
@fragment
fn frag(f:Draw,@builtin(front_facing) front:bool)->@location(0) vec4f{
 let k=i32(round(f.tint.w));
 let p=f.p;let V=normalize(actorEye()-p);let L=cam.light.xyz;
 let b=normalize(f.n);
 let n=select(-b,b,dot(b,V)>0.);
 let shade=visible(p,b);
 let point=lampAt(p,n,k==10||k==12);
 let diffuse=softLight(p,n,L,shade,1.)+lampDiffuse(n,point,k==2||k==9);
 let light=.74+.26*shade;
 let spec=vec3f(gloss(n,V,L,.44,.038)*shade*cam.room.y)+lampGloss(n,V,point,.44,.038);
 var c=f.tint.rgb*diffuse;
 if(k==1){c=eye(f,V,L,shade,point);}
 if(k==2){c=c*.863+spec*.58+vec3f(.035,.017,.012);}
 if(k==3||k==11){c=c*mix(.184,.661,shade)+spec*.18;}
 if(k==4){c=enamel(f,V,n,diffuse,spec);}
 if(k==5||k==13){c*=.52;}
 if(k==12){
  let angle=1.-sat(dot(n,V));
  let pearl=f.tint.b>.45*f.tint.r;
  let rough=select(.163,.237,pearl)+.012*noise(p.zy*5.2);
  let gold=clamp(f.tint.rgb*vec3f(1.086,.864,.687),vec3f(.016),vec3f(.98));
  let reflectance=select(gold,vec3f(.076,.07,.068),pearl);
  let env=probeSpec(worldNormal(n),worldNormal(V),rough,reflectance);
  let key=gloss(n,V,L,rough,.592)*shade*cam.room.y;
  let local=lampGloss(n,V,point,rough,.493);
  let base=select(.054*gold,f.tint.rgb*(.558+.093*angle),pearl);
  let lustre=select(.79,.246,pearl);
  c=base*diffuse+env*(.48+.79*shade)+lustre*(key+local)*(reflectance+.124*angle);
 }
 if(k==6){
   let rim=pow(1.-sat(dot(V,n)),4.);
   c=f.tint.rgb*diffuse+spec*.62+vec3f(.151,.167,.18)*rim;
 }
 if(k==7){
  let facing=sat(dot(n,V));
  let reflection=reflect(-V,n);
  let edge=pow(1.-facing,4.);
  let gleam=smoothstep(.23,.76,reflection.y)*(.62+.38*reflection.x);
  let lamp=1.-smoothstep(max(.0,point.ratio-.056),point.ratio+.042,length(reflection-point.l));
  let window=1.-smoothstep(.072,.289,length(reflection-L));
  let reflected=point.power*lamp*1.25+vec3f(.786,.854,.95)*window*shade*cam.room.y;
  let intensity=min(1.,length(reflected));
  let dark=cam.finish.z>1.5;
  let pane=select(vec3f(.046,.054,.062),vec3f(.077,.037,.021),dark);
  return vec4f(pane+indirect(p,reflection)*.106+reflected*.82+gleam*.13+edge*.09,select(.072,.553,dark)+.14*gleam+.18*edge+.234*intensity);
 }
 if(k==8){
  let grain=noise(vec2f(p.x+.29*p.z,p.y+.13*p.z)*vec2f(2.1,4.8));
  let rib=.5+.5*cos(13.71*p.x+2.07*p.y+5.*p.z);
  c=f.tint.rgb*(diffuse+.041)*(.882+.212*grain+.109*rib)+.06*spec;
  c+=vec3f(.022,.023,.024)*pow(1.-sat(dot(n,V)),3.);
 }
 if(k==9){c=c*vec3f(.94,.997,.97)+spec*.52;}
 if(k==10){
  let weave=noise(vec2f(p.x*.941+p.z*.91,p.x*1.16+p.y*2.1));
  c=vec3f(.059,.104,.172)*diffuse*(.934+.286*weave)*f.tint.rgb;
 }
 return vec4f(c,1.);
}
`
