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
// Incisal wear is geometry. The tooth-local coordinate is independent
// of the moving lower arch, so the small lobes stay on the cutting edge.
fn enamelSeed(side:f32,x:f32)->f32{
 return hash(vec2f(side+13.*step(0.,x),cam.finish.z*9.));
}
fn crown(v:Vertex)->vec3f{
 let u=v.tint.x;
 let lower=step(7.5,v.tint.z);
 let side=v.tint.z-8.*lower;
 let seed=enamelSeed(v.tint.z,v.uv.x);
 let incisor=1.-smoothstep(1.,2.,side);
 let edge=1.-smoothstep(.0,.16,v.uv.y);
 let wear=.057*cos(9.7*u+2.9*seed)+.022*sin(18.9*u+3.1*seed);
 let slope=(seed-.5)*(.18+.21*u);
 let high=(1.-2.*lower)*(.068*side*seed+incisor*(slope+wear*edge));
 let relief=.071*sin(u*7.9+seed)*smoothstep(.07,.87,v.tint.y)*(1.-edge);
 return v.p+vec3f(0.,high,relief);
}
fn solidPos(v:Vertex)->vec3f{
 if(v.tint.w==4.){return crown(v);}
 return select(v.p,plait(v.p,linkage[0]),tie(v));
}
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
 let keyFilter=throughLens(f.p,0);
 let light=ambient+keyFilter*.678*sat(dot(n,L))*cam.room.y*mix(.44,1.,access)+lampDiffuse(n,bulb,false)*.88;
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
 let glitter=(1.45*sheen+.199*spot+.039*pane+.038*bell(panel/.39))*cam.room.z+.687*keyFilter*window*access*cam.room.y;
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
// The lip line is measured in the posed mesh. Use the angular width of
// the opening rather than the direct shadow of the upper lip alone.
fn apertureAt(x:f32)->vec2f{
 let t=clamp(6.+6.*x/max(.5,cam.aperture[6].z),0.,11.999);
 let i=u32(t);
 return mix(mouthEdge(i),mouthEdge(i+1u),fract(t));
}
fn mouthLight(diffuse:vec3f)->vec3f{
 let sky=vec3f(.214,.185,.167)*cam.room.z;
 let bounce=vec3f(.126,.108,.099)*cam.room.x+.061*cam.room.y;
 return sky+bounce+min(diffuse*.34,vec3f(.327));
}
fn tissue(f:Draw,V:vec3f,n:vec3f,diffuse:vec3f,spec:vec3f,lining:bool)->vec3f{
 let x=f.p.x;
 let rim=apertureAt(x);
 let centre=mouthEdge(6u);
 let gap=max(0.,centre.x-centre.y);
 let local=sat((rim.x-rim.y)*.129);
 let open=smoothstep(.03,10.6,gap);
 let wet=pow(1.-sat(dot(V,n)),2.);
 let light=mouthLight(diffuse);
 let tongue=f.tint.z>f.tint.y*1.3;
 let depth=clamp(f.uv.y,0.,1.);
 // Indirect light is warmest on the cheek wall and fades through
 // the vestibule. The depth coordinate follows the moving wet edge.
 let falloff=exp(-2.87*depth);
 let inner=mix(vec3f(.104,.023,.020),vec3f(.242,.057,.044),falloff);
 let scatter=inner*(.54+.31*open+.21*local)*(.68+.32*bell((x+.64)/13.))+f.tint.rgb*.24;
 if(!lining && tongue){
  // Wet filiform relief follows the tongue's material chart. Soft
  // occlusion from the upper incisors deepens towards the root.
  let q=f.uv;
  let grain=noise(q*3.97);
  let fleck=noise(8.48*q.yx+1.12*grain);
  let bend=vec2f(grain,fleck)*.24;
  let w=normalize(n+vec3f(bend.x,bend.y,.17*grain));
  let exposed=smoothstep(-.27,12.85,q.y);
  let lateral=bell((q.x-.3)/13.8);
  let sulcus=bell((q.x+.37*sin(.227*q.y))/1.46);
  let aperture=smoothstep(.71,3.8,rim.x-f.p.y)*smoothstep(-2.,1.83,f.p.y-rim.y);
  let occlusion=(.18+.82*exposed)*(.37+.63*lateral)*(.34+.66*aperture);
  let lift=sat(dot(w,vec3f(-.37,.421,.813))*.73+.22);
  let scatter=vec3f(.052,.012,.014)+mix(vec3f(.206,.038,.045),vec3f(.361,.09,.092),lift)*occlusion;
  let pigment=(1.+.16*grain+.182*fleck-.235*sulcus)*(.49+.46*open+.215*local);
  let gloss=pow(sat(dot(w,normalize(V+vec3f(-.337,.817,.294)))),39.);
  let gleam=(.0009+.054*gloss)*occlusion*cam.room.z*(.56+grain);
  return scatter*light*pigment+gleam;
 }
 let reflected=vec3f(.197,.052,.044)*(.31+.47*open+.24*local);
 let film=vec3f(.014,.009,.007)*wet+min(vec3f(.055),spec*.26);
 let polish=select(.16+.51*local,falloff*.62,lining);
 return light*select(reflected,scatter,lining)+film*polish;
}
fn enamel(f:Draw,V:vec3f,n:vec3f,diffuse:vec3f,spec:vec3f)->vec3f{
 let x=f.uv.x;
 let y=f.uv.y;
 let u=f.tint.x;
 let rim=apertureAt(x);
 let gap=vec2f(rim.x-f.p.y,f.p.y-rim.y);
 let lower=step(7.5,f.tint.z);
 let side=f.tint.z-8.*lower;
 let depth=6.9+3.54*lower+.00564*x*x;
 let exposure=max(0.,.5*dot(atan(gap/depth),vec2f(1.)));
 let corners=(1.-.49*smoothstep(6.,22.,abs(x)))*(1.-.52*smoothstep(2.,5.,side));
 let lipShade=.63+.37*smoothstep(-.4,1.98,gap.x);
 let front=smoothstep(-.23,.86,f.tint.y);
 let seed=enamelSeed(f.tint.z,x);
 let incisor=1.-smoothstep(1.,2.,side);
 let canine=bell((side-2.)/.49);
 let mm=vec2f(x,10.94*y);
 let phase=seed*6.28+.28*noise(mm*.71);
 let fine=1.-smoothstep(.056,.16,1./max(.1,cam.region.w));
 let grain=noise(mm*vec2f(6.11,4.87))*fine;
 let waves=sin(39.*mm.y-3.1*u*u+phase+2.1*noise(mm*1.1))*fine;
 let ridges=cos(9.3*u+1.4*seed+.81*y);
 let furrows=sin(9.3*u+1.4*seed+.81*y);
 let body=incisor*bell((y-.276)/.294);
 let surface=normalize(n+vec3f(.081*furrows*body+.018*grain,.006*waves+.014*grain,0.)*front);
 // Three dentine lobes terminate just inside the cooler enamel shell.
 // The thin glassy rim and the interproximal faces transmit more light.
 let lobes=.104+.046*ridges*incisor+.012*noise(mm*2.7)+.019*seed;
 let rimDepth=1.-smoothstep(.002,lobes+.077,y);
 let halo=bell((y-.022)/.024)*(1.-.48*abs(u));
 let root=smoothstep(.22,.82,y);
 let edge=smoothstep(.59,1.035,abs(u));
 let thickness=(.028+.059*canine)*front+.085*root;
 let dentine=mix(vec3f(.823,.763,.672),vec3f(.756,.672,.572),thickness*2.6);
 let shell=mix(dentine,vec3f(.471,.508,.566),.9*rimDepth+.094*edge);
 let tone=.882+.086*seed+.057*ridges*body+.016*grain+.005*waves;
 let facing=(.536+.426*front+.026*u+.089*surface.z)*(1.-.477*edge);
 let color=shell*tone*facing*(1.-.314*root-.061*canine)+vec3f(.128,.131,.126)*halo;
 let lowerBounce=mix(vec3f(1.),vec3f(.819,.58,.47),lower*smoothstep(.65,3.8,side));
 let light=mouthLight(diffuse);
 let energy=(.378+1.019*(1.-exp(-4.9*exposure)))*corners*lipShade;
 // The saliva film only reflects the part of the room seen through
 // the lips. The narrow lobe moves with the viewer.
 let shine=probeSpec(worldNormal(surface),worldNormal(V),.162+.036*seed,vec3f(.039));
 let wet=pow(sat(dot(surface,normalize(V+cam.light.xyz))),54.);
 let r=reflect(-V,surface);
 let h=normalize(cam.light.xyz+vec3f(.28,-.38,.68));
 let delta=r-h;
 let strip=bell((delta.y+.15*delta.x)/.113)*bell(delta.x/.628);
 let window=bell((r.x-.34)/.117)*bell((r.y+.25)/.28);
 let lobespec=bell((u+.32-.26*y+.094*seed)/.206)*bell((y-.232)/.168);
 let film=(min(shine,vec3f(.142))*.81+min(spec,vec3f(.088))+.162*wet+.068*lobespec+
   cam.room.z*(.264*strip+.123*window)*smoothstep(.15,.83,r.z))*front;
 return energy*(light*color*lowerBounce*(1.-.23*smoothstep(.04,.576,y))+film*(.27+.73*smoothstep(.04,.31,exposure)));
}
// The studio is resolved once before drawing corrective lenses. Use
// the local lens normal and Snell's law to sample the face through the
// glass, retaining its colour channels in linear space.
@group(0) @binding(24) var behind:texture_2d<f32>;
@fragment
fn transmit(f:Draw)->@location(0) vec4f{
 let p=f.p;
 let v=normalize(actorEye()-p);
 let n=normalize(f.n);
 let nV=sat(dot(v,n));
 let ray=refract(-v,n,1./1.53);
 let distanceInGlass=1.62/max(.5,-dot(ray,n));
 let axis=vec2f(sign(p.x)*35.,-2.);
 let bend=vec3f((p.xy-axis)*.012,0.);
 let image=project(p+ray*distanceInGlass+bend);
 let uv=image.xy/image.w*vec2f(.5,-.5)+.5;
 let scene=textureSampleLevel(behind,linear,uv,0.);
 let tint=cam.lenses.w;
 let attenuation=lensTransmittance(p.y,distanceInGlass/1.62);
 let edge=pow(1.-nV,5.);
 let coat=mix(vec3f(.014,.019,.027),vec3f(.033,.014,.026),1.-nV);
 let coating=mix(coat,vec3f(.062,.065,.072),tint*tint);
 let F=coating+(.82-coating)*edge;
 let d=reflect(-v,n);
 let room=environment(worldNormal(d),.068);
 let back=environment(worldNormal(normalize(d+.022*n)),.097);
 let lamp=lampAt(p,n,true);
 let bulb=1.-smoothstep(max(0.,lamp.ratio-.016),lamp.ratio+.035,length(d-lamp.l));
 let key=1.-smoothstep(.059,.14,length(d-cam.light.xyz));
 let shade=visible(p,n);
 let illumination=10.4*lamp.power*bulb+vec3f(10.3,11.4,12.1)*key*cam.room.y*shade;
 let reflected=(.71*room+.29*back)*(.53+.47*shade)+illumination;
 return vec4f(scene.rgb*attenuation*(1.-F)+reflected*F,scene.a);
}
// Consistent pigment and polishing across rims, bridge, rivets and temples.
fn eyewear(f:Draw,V:vec3f,n:vec3f,diffuse:vec3f,access:f32,point:LampSample)->vec4f{
 let p=f.p;
 let dye=f.tint.rgb;
 // Custom frames store the finish in an otherwise unused UV channel.
 let custom=f.uv.x>1.5;
 let titanium=abs(f.uv.x-3.)<.1;
 let metal=titanium||(!custom&&dye.r>.43);
 let amber=!custom&&dye.r>.012&&dye.g<.0075;
 let pad=abs(f.uv.x-4.)<.1||(!custom&&!metal&&dye.r>.012&&dye.g>.0075);
 let grazing=pow(1.-sat(dot(n,V)),3.);
 if(pad){
  // A thin silicone saddle lets the lit skin show through. Blend
  // premultiplied scatter and the reflection before lens transmission.
  let f0=vec3f(.029,.031,.034);
  let edge=pow(1.-sat(dot(V,n)),1.64);
  let glossEnv=probeSpec(worldNormal(n),worldNormal(V),.283,f0);
  let spec=vec3f(gloss(n,V,cam.light.xyz,.277,.032)*access*cam.room.y)+lampGloss(n,V,point,.277,.032);
  let opacity=.146+.47*edge;
  return vec4f(vec3f(.247,.195,.16)*diffuse*opacity+glossEnv*(.42+.59*access)+spec*.57,opacity);
 }
 let q=vec2f(.48*p.x+.63*p.z,.71*p.y-.27*p.z);
 let veil=noise(q*.36+vec2f(.64,-1.273));
 let sheet=noise(q*.58+.66*veil)+.48*noise(q*1.35+.3*veil)+.21*noise(q*3.23);
 let pearl=smoothstep(.058,.498,sheet+.47*veil);
 let fine=noise(8.7*q);
 let dark=vec3f(.0068,.0028,.0021);
 let honey=vec3f(.182,.049,.008)*(.63+.9*veil+.17*fine);
 let fleck=mix(dark,honey,pearl)+vec3f(.014,.004,.001)*grazing;
 let layer=smoothstep(.35,.91,grazing);
 let resin=dye*(.92+.19*sheet+.09*veil)+sqrt(dye)*(.17*layer+.023*pearl);
 let plastic=select(select(dye*(.82+.19*sheet),fleck,amber),resin,custom);
 let brush=noise(vec2f(.91*p.x+.63*p.z,33.*p.y+.8*p.z));
 let rough=select(select(.186+.024*sheet+.009*fine,.151+.018*fine,metal),.263+.067*brush,titanium);
 let f0=select(vec3f(.041,.039,.037),dye,metal);
 let env=probeSpec(worldNormal(n),worldNormal(V),rough,f0);
 let source=gloss(n,V,cam.light.xyz,rough,1.)*cam.room.y*access;
 let local=lampGloss(n,V,point,rough,1.);
 let polished=(source+local)*f0;
 let body=select(plastic*(.88+.12*grazing),dye*select(.071,.109+.035*brush,titanium),metal);
 return vec4f(body*diffuse+env*(.39+.61*access)+polished*.78,1.);
}
@fragment
fn frag(f:Draw,@builtin(front_facing) front:bool)->@location(0) vec4f{
 let k=i32(round(f.tint.w));
 let p=f.p;let V=normalize(actorEye()-p);let L=cam.light.xyz;
 let b=normalize(f.n);
 let n=select(-b,b,dot(b,V)>0.);
 let shade=visible(p,b);
 let point=lampAt(p,n,k==10||k==12);
 let diffuse=softLight(p,n,L,shade,1.,vec3f(1.))+lampDiffuse(n,point,k==2||k==9);
 let light=.74+.26*shade;
 let spec=vec3f(gloss(n,V,L,.44,.038)*shade*cam.room.y)+lampGloss(n,V,point,.44,.038);
 var c=f.tint.rgb*diffuse;
 if(k==1){c=eye(f,V,L,shade,filteredLamp(p,point));}
 if(k==2){c=c*.863+spec*.58+vec3f(.035,.017,.012);}
 if(k==3||k==11){c=tissue(f,V,n,diffuse,spec,k==3);}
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
 if(k==6 && p.z> -77.){
  let part=eyewear(f,V,n,diffuse,shade,point);
  if(!front&&part.a<1.){discard;}
  return part;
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
