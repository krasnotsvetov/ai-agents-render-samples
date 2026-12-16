import {reflection} from './environment.js'
import {microgeometry} from './complexion.js'
import {common} from './common.js'
import {lighting} from './lights.js'
export const skinShader=common+microgeometry+lighting+reflection+`
@group(0) @binding(1) var<storage,read> v:array<Skin>;
@group(0) @binding(2) var base:texture_2d<f32>;
@group(0) @binding(3) var cutis:texture_2d<f32>;
@group(0) @binding(4) var lip:texture_2d<f32>;
@group(0) @binding(5) var smoothMap:sampler;
@group(0) @binding(6) var tiled:sampler;
@group(0) @binding(7) var earMap:texture_2d<f32>;
struct Vary{
 @builtin(position) clip:vec4f,@location(0) p:vec4f,@location(1) n:vec4f,
 @location(2) chart:vec4f,@location(3) paint:vec4f,@location(4) aux:vec4f,
}
@vertex
fn vert(@builtin(vertex_index) id:u32)->Vary{
 let a=v[id];
 let p=boundPoint(a.p.xyz);
 return Vary(project(p),vec4f(p,a.p.w),vec4f(boundNormal(a.p.xyz,a.n.xyz),a.n.w),a.chart,a.paint,a.aux);
}
@vertex
fn depth(@builtin(vertex_index) id:u32)->@builtin(position) vec4f{return sunSpace(boundPoint(v[id].p.xyz));}
@vertex
fn localCast(@builtin(vertex_index) id:u32)->@builtin(position) vec4f{return lampSpace(boundPoint(v[id].p.xyz));}
@vertex
fn sunCast(@builtin(vertex_index) id:u32)->@builtin(position) vec4f{return sunProjection(toHall(boundPoint(v[id].p.xyz)));}
fn spray(q:vec2f,amount:f32)->vec3f{
 let cell=q/3.67;
 let tile=floor(cell);
 let seed=hash(tile);
 let center=vec2f(.2,.19)+.6*vec2f(hash(tile+3.1),hash(tile+7.61));
 let r=(fract(cell)-center)/(.016+.065*seed*seed);
 let d=vec2f(r.x,r.y*.78);
 let here=(1.-smoothstep(.54,1.,dot(d,d)))*smoothstep(seed-.092,seed+.212,amount)*smoothstep(.05,.4,amount);
 return vec3f(.44*d*here,here);
}
// Reproject the missing high-frequency height derivatives into the surface.
// dr is measured in lip-chart mm. Use the same signed field for shading
// and geometry, with a derivative-only band near the screen Nyquist limit.
fn lipGradient(b:vec3f,dx:vec3f,dy:vec3f,u:vec2f,x:vec2f,y:vec2f,
           residual:vec2f,red:f32,pitch:f32)->vec3f{
 if(red<.003){return vec3f(0.);}
 let w=vec2f(64.,32.);
 let texel=vec2f(1./1024.,1./512.);
 let lod=clamp(log2(max(length(x),length(y))*13.5),0.,3.1);
 let stepMM=max(.069,pitch*.68);
 let su=vec2f(stepMM/w.x,0.);let sv=vec2f(0.,stepMM/w.y);
 let du=textureSampleLevel(lip,smoothMap,u+su,lod).a-textureSampleLevel(lip,smoothMap,u-su,lod).a;
 let dv=textureSampleLevel(lip,smoothMap,u+sv,lod).a-textureSampleLevel(lip,smoothMap,u-sv,lod).a;
 let coarse=vec2f(du,dv)*(.5/stepMM);
 let resolved=smoothstep(.062,.35,pitch);
 let grad=red*(residual*(.73-.53*resolved)+coarse*(.246+.446*resolved));
 let r=cross(dy,b);let t=cross(b,dx);
 let determinant=dot(dx,r);
 let norm=sign(determinant)/max(.000001,abs(determinant));
 return (r*dot(x,grad)+t*dot(y,grad))*norm;
}
fn lipOcclusion(u:vec2f,h:f32,red:f32,pitch:f32)->f32{
 if(red<.005){return 0.;}
 let r=max(.174,pitch);
 let stepU=vec2f(r/64.,0.);
 let l=clamp(log2(max(.08,pitch)*12.),0.,3.5);
 let left=textureSampleLevel(lip,smoothMap,u-stepU,l).a;
 let right=textureSampleLevel(lip,smoothMap,u+stepU,l).a;
 let left2=textureSampleLevel(lip,smoothMap,u-2.67*stepU,l).a;
 let right2=textureSampleLevel(lip,smoothMap,u+2.67*stepU,l).a;
 let valley=max(0.,min(left,right)-h)+.42*max(0.,min(left2,right2)-h);
 return red*sat(valley/(r*.66));
}
// Millimetre-scale variation in anatomical coordinates. Separate shape,
// pigment and oil breakup so a pore does not become a painted black dot.
fn epidermis(p:vec3f,nose:f32,cheek:f32,brow:f32,lid:f32,pitch:f32)->vec4f{
 let x=abs(p.x); let side=sign(p.x);
 let q=p.xy+vec2f(.146,.051)*p.z;
 let blend=noise(q*.18)*.65+noise(q*.41)*.32;
 let mound=skinMarks(p.xy);
 let pink=mound.x;let crown=mound.y;
 let mottling=noise(q*.377)+.4*noise(q*.72);
 let arc=(x-32.)*.076;
 let groove=p.y+9.97+side*.49-arc*arc*2.15+.18*mottling+.18*sin(p.x*1.32);
 let canthus=p.y+4.3+.32*side+.31*mottling;
 let crease=bell(groove/.344)*bell(arc)*(.71+.49*blend)+
    (.68*bell((canthus+.38*(x-49.))/.205)+.44*bell((canthus+2.9+.66*(x-50.))/.242))*bell((x-52.)/5.6);
 let forehead=(p.y-36.5-.94*side-.0026*p.x*p.x+.47*mottling+.53*sin(.23*p.x));
 let line=bell(forehead/.369)*bell((p.x-3.)/29.)*(.44+.66*blend);
 let furrow=(crease+line)*(1.-smoothstep(.33,1.12,pitch));
 return vec4f(.053*crown-.115*furrow,.144*furrow,
   .185*pink+.032*mottling*(nose+cheek+brow),.19*furrow+.113*mottling);
}
struct Layers{
 @location(0) diffuse:vec4f,@location(1) reflected:vec4f,
}
@fragment
fn frag(f:Vary)->Layers{
 let s=vec3f(f.chart.w,f.paint.zw);
 let p=f.p.xyz;let b=normalize(f.n.xyz);
 let x=abs(p.x);let y=p.y;
 let V=normalize(actorEye()-p);let L=cam.light.xyz;
 let dx=dpdx(p);let dy=dpdy(p);
 let pitch=clamp(.5*(length(dx)+length(dy)),.013,5.);
 let access=visible(p,b);
 let bulb=filteredLamp(p,lampAt(p,b,false));
 let filtered=throughLens(p,0);
 // Negative U in the unused ear chart records distance into each nasal
 // passage. Attenuate indirect illumination behind the rim as the visible
 // fraction of sky falls. The direct shadow still follows the actual mesh.
 let passage=max(0.,-f.aux.x)*select(0.,1.,abs(s.x)<25.);
 let mucosa=smoothstep(.23,2.12,passage);
 let openSky=.026+.974/(1.+.086*passage*passage);
 let ao=mix(clamp(f.aux.w,.016,1.),1.,.112)*openSky;
 let wrinkle=cam.material.x;
 let ambient=cam.material.z;
 let heat=smoothstep(.066,.984,cam.material.w);
 // Break bilateral repetition in the pigment without moving any lids,
 // brow hairs, lip margin or facial landmarks. Units are atlas texels.
 let highBrow=smoothstep(8.,24.,s.y)*(1.-smoothstep(52.,82.,s.y));
 let across=smoothstep(-16.,13.,s.x);
 let tintOffset=vec2f(-.48+1.53*across,.81-.36*across)*highBrow;
 let warp=vec2f(noise(s.xy*.094+19.7*cam.finish.z),noise(s.yx*.083-8.16));
 let atlas=f.chart.xy+(tintOffset*vec2f(3.64,4.87)+highBrow*warp*5.91)/vec2f(textureDimensions(base));
 let baseColor=textureSample(base,smoothMap,atlas).rgb;
 // Remove the reflected fold from the source between the brows. Keep a
 // low-frequency skin tone, then restore detail in a new, asymmetric chart.
 let center=smoothstep(.8,8.5,s.y)*(1.-smoothstep(27.,39.,s.y))*
    (1.-smoothstep(7.,16.,abs(s.x)))*smoothstep(55.,76.,s.z);
 let broadBase=textureSampleLevel(base,smoothMap,atlas,4.2).rgb;
 let sampleUV=atlas+(vec2f(4.4,-143.)+vec2f(1.39*s.y,-.92*s.x)+warp*7.26)/vec2f(textureDimensions(base));
 let donor=textureSample(base,smoothMap,sampleUV).rgb;
 let meanDonor=textureSampleLevel(base,smoothMap,sampleUV,3.8).rgb;
 let glabella=broadBase*clamp((donor+.032)/(meanDonor+.032),vec3f(.745),vec3f(1.268));
 let pigment=mix(baseColor,glabella,center*.925);
 // Convert the mesh chart to the character's own ear texture.
 let pinnaUV=2.*f.aux.xy-select(vec2f(1.,0.),vec2f(0.,1.),cam.finish.z>1.5);
 let ears=textureSample(earMap,smoothMap,pinnaUV).rgb;
 let mouthUV=lipUV(f.chart);
 let lab=textureSample(lip,smoothMap,mouthUV);
 let lx=dpdx(lipPoint(f.chart));let ly=dpdy(lipPoint(f.chart));
 let flow=lipPoint(f.chart);
 let stripe=textureSample(cutis,tiled,(flow*vec2f(1.34,.414)+vec2f(.133,.41)*sin(.424*flow.y+.318*flow.x))/39.1);
 let tx=textureSample(cutis,tiled,s.yz/43.2);
 let ty=textureSample(cutis,tiled,s.xz/43.2);
 let tz=textureSample(cutis,tiled,s.xy/43.2);
 let rot=mat2x2f(vec2f(.8,.6),vec2f(-.6,.8));
 let sx=textureSample(cutis,tiled,rot*s.yz/80.2+vec2f(.4291,.6307));
 let sy=textureSample(cutis,tiled,rot*s.xz/80.2+vec2f(.8349,.0607));
 let sz=textureSample(cutis,tiled,rot*s.xy/80.2+vec2f(.1944,.2175));
 let weights=b*b*b*b;
 let triple=weights/max(.01,dot(weights,vec3f(1.)));
 let pore=tx*triple.x+ty*triple.y+tz*triple.z;
 let secondary=sx*triple.x+sy*triple.y+sz*triple.z;
 let ax=(sx.rg-.5)*rot;let ay=(sy.rg-.5)*rot;let az=(sz.rg-.5)*rot;
 let broadSlope=vec3f(0.,ax)*triple.x+vec3f(ay.x,0.,ay.y)*triple.y+vec3f(az,0.)*triple.z;
 let mask=smoothstep(35.,69.,s.z);
 let pinna=clamp(f.aux.z,0.,1.);
 let flankSkin=max(pinna,1.-mask*smoothstep(-120.,-83.,s.y)*(1.-smoothstep(51.,76.,s.y)));
 let mottles=mottled(s,triple);
 let bands=neckDetail(s);
 let lipT=flow.x/cam.region.y;
 let corner=abs(lipT);
 let bow=(1.+.17*bell((abs(flow.x)-5.8)/4.3)-.079*bell(flow.x/3.2));
 let radius=select(10.43,7.44*bow,flow.y>0.)*select(1.,1.16,cam.finish.z>1.5);
 let envelope=sqrt(max(.0,1.-lipT*lipT));
 let band=1.-smoothstep(-2.31,.951,abs(flow.y)-radius*envelope);
 let red=mask*band*(1.-smoothstep(.85,1.05,corner));
 let cheek=bell((x-30.)/22.)*bell((y+24.)/19.)*mask;
 let nose=bell(x/16.8)*bell((y+31.)/17.)*mask;
 let brow=bell((y-39.)/24.)*mask;
 let temples=bell((x-56.)/19.)*bell((y-15.)/32.);
 let tzone=sat(.21+.83*nose+.51*brow+.41*temples+.123*cheek);
 let lid=bell((x-33.)/19.)*bell((y+1.)/12.)*mask;
 let irregular=noise(s.xy*.228+.092*s.z);
 let capillary=noise(s.xy*.049-.036*s.z);
 let grain=(noise(1.37*(s.xy+.29*s.z))*.066+noise(3.21*(s.xy+.29*s.z))*.048)*mask*(1.-red);
 let film=heat*sat((.28+.57*tzone+.22*temples)*(.81+.84*irregular+.64*(pore.a-.5)))*(1.-.91*red);
 let saturation=film*(.28+temples+brow);
 let frontDrops=spray(p.xy,saturation)*triple.z;
 let sideDrops=spray(p.zy,saturation)*triple.x;
 let drops=frontDrops+sideDrops;
 let fine=1.-smoothstep(.151,.69,pitch);
 let wide=1.-smoothstep(.32,1.07,pitch);
 let strength=(1.04+.77*cheek+.51*nose+.39*brow+.617*flankSkin)*(1.-.74*lid)*(1.-.83*red);
 let slope=(vec3f(0.,tx.r-.5,tx.g-.5)*triple.x+vec3f(ty.r-.5,0.,ty.g-.5)*triple.y+
   vec3f(tz.r-.5,tz.g-.5,0.)*triple.z)*fine*1.12+broadSlope*.621*wide;
 let pores=(.62*pore.b*fine+.57*secondary.b*wide)*strength*wrinkle;
 let inner=red*bell(f.chart.z/4.);
 let fineLip=lipGradient(b,dx,dy,mouthUV,lx,ly,lab.rg-.5,red,pitch);
 let secondaryLip=vec3f((stripe.rg-.5)*vec2f(1.44,.714),0.)*red;
 let poreSet=folliclesAt(s,b,zoneAt(s,pinna),pitch);
 let fineAmount=(1.-red)*cam.finish.y*wrinkle*(1.-mucosa);
 let cells=vec2f(poreSet.height,poreSet.absorption)*fineAmount;
 let strain=expressionRelief(s)*wrinkle*cam.finish.y;
 let localDetail=vec4f(.74*strain,.53*max(0.,-strain),0.,-.48*strain)+epidermis(s,nose,cheek,brow,lid,pitch)*mask*(1.-red)*cam.finish.y+vec4f(.724*bands.x*flankSkin*wrinkle,cells.y,0.,.628*cells.y);
 let tangentX=cross(dy,b);let tangentY=cross(b,dx);
 let determinant=dot(tangentX,dx);
 let localSlope=(dpdx(localDetail.x)*tangentX+dpdy(localDetail.x)*tangentY)*sign(determinant)/max(.000001,abs(determinant));
 let holes=(dot(poreSet.slope,dpdx(s))*tangentX+dot(poreSet.slope,dpdy(s))*tangentY)*fineAmount;
 let residual=holes*sign(determinant)/max(.000001,abs(determinant));
 let grad=slope*strength*(1.+.293*cam.finish.y)+fineLip+secondaryLip-localSlope+residual*(1.12-.238*smoothstep(3.,11.,cam.region.w));
 let n=normalize(b-wrinkle*(1.-.94*mucosa)*1.03*(grad-b*dot(grad,b)));
 let wet=normalize(mix(n,b,.43*film)+vec3f(drops.xy,0.)*fine);
 let bed=max(0.,f.p.w)*(1.-red)*(1.-cam.up.w);
 let follicles=1.-exp(-bed*(.58+irregular*.57+.61*pore.a));
 let hair=smoothstep(-1.04,1.41,f.n.w+1.17*irregular);
 let browBand=bell((y-18.47+.0066*(x-33.)*(x-33.)+.034*p.x)/4.21)*smoothstep(11.,20.,x)*
   (1.-smoothstep(48.,62.,x))*mask;
 let lipCavity=(red*lab.b*.528+.397*lipOcclusion(mouthUV,lab.a,red,pitch))*wrinkle;
 let leon=cam.finish.z>1.5;
 let complexion=select(vec3f(.519,.242,.159),vec3f(.236,.085,.044),leon);
 let broad=textureSampleLevel(base,smoothMap,f.chart.xy,5.35).rgb;
 let orbital=bell((x-select(31.,34.,leon))/19.)*bell((y+8.)/12.);
 let adjust=clamp((complexion+.038)/(broad+.038),vec3f(.79),vec3f(1.88,2.1,2.04));
 let lift=(.41+.38*orbital)*(1.-red)*smoothstep(.006,.126,dot(pigment,vec3f(.31,.53,.16)));
 let foundation=mix(pigment,pigment*adjust,lift);
 let rollOff=smoothstep(19.,59.,p.z)*(1.-smoothstep(54.,81.,x))*(1.-smoothstep(51.,83.,y));
 var dyed=mix(foundation,complexion,mix(.16,.036,select(0.,1.,leon))*(1.-red));
 if(leon){
  // Separate baked beard tones from the hair volume. Retain the lips,
  // nostrils, eyelids and their own colour during a shave.
  let t=f.chart.z;
  let mustache=smoothstep(-6.,2.,t)*(1.-smoothstep(20.-x*.025,31.-x*.06,t))*(1.-smoothstep(35.,53.,x));
  let jawShade=1.-smoothstep(-15.+.53*x,-1.+.57*x,t);
  let beardArea=sat(mustache+jawShade+bell((t+1.3)/10.)*smoothstep(16.,32.,x))*smoothstep(9.,44.,p.z);
  let tone=textureSampleLevel(base,smoothMap,f.chart.xy,5.).rgb;
  let variance=clamp(.19*(foundation-tone),vec3f(-.009,-.005,-.004),vec3f(.009,.008,.006));
  let cleared=complexion*vec3f(.97,.95,.94)*(.973+.152*irregular+.115*capillary+.049*(pore.a-.5))+variance;
  let edgeTone=smoothstep(.57,1.05,corner);
  let lowerMix=sat(.149+.889*(1.-smoothstep(-3.1,2.7,t))-.174*edgeTone);
  let mouth=mix(vec3f(.119,.038,.034),vec3f(.267,.096,.083),lowerMix);
  let lipCloud=noise(s.xy*.36-vec2f(9.14,4.55))+.51*noise(s.yx*1.814+.61*s.z);
  let toneVar=vec3f(.043,.008,.003)*lipCloud+vec3f(.009,.004,.004)*capillary;
  let lipColor=(mouth+variance+toneVar)*(1.+irregular*.137+.073*capillary);
  dyed=mix(dyed,mix(cleared,lipColor,red),beardArea);
 }
 var dye=mix(complexion,dyed,f.paint.x*mix(.44,1.,rollOff));
 dye*=vec3f(1.+grain*cam.finish.y*wide)+vec3f(.048,-.033,-.026)*(irregular+capillary);
 dye*=1.+vec3f(.55,-.84,-.63)*localDetail.z-vec3f(.816,.958,1.)*localDetail.y;
 dye*=vec3f(1.)-vec3f(.023,.126,.091)*(.28*nose+.26*cheek+.67*heat*cheek);
 let rolled=bell((abs(f.chart.z)-6.3)/3.2)*bell(p.x/19.)*mask;
 dye=mix(dye,complexion*vec3f(1.,.79,.82),.136*rolled*(1.-red));
 let seal=bell((f.chart.z+.064)/1.146)*red;
 let seam=bell(f.chart.z/.419)*red;
 let ridge=red*(lab.a-.51)*wrinkle;
 let microlines=(stripe.b*.28+lab.b*.113)*red*wrinkle;
 dye*=1.+ridge*vec3f(.161,.071,.061)-microlines*vec3f(.31,.38,.45);
 dye*=1.-vec3f(.118,.243,.218)*seal;
 dye+=vec3f(.032,.009,.006)*red*bell((f.chart.z+6.84)/3.45);
 dye*=1.-vec3f(.46,.555,.516)*seam;
 dye=mix(dye,complexion*vec3f(1.02,.96,.93)*clamp(ears/complexion,vec3f(.52),vec3f(1.18)),.71*f.aux.z);
 let sepia=mix(.26,1.12,flankSkin);
 let patina=vec3f(.094,.112,.098)*mottles.x+vec3f(.041,-.063,-.048)*mottles.y;
 dye*=1.+sepia*(patina+vec3f(.069,.059,.028)*flankSkin*irregular);
 dye*=1.-sepia*vec3f(.265,.368,.39)*mottles.z*wide*cam.finish.y;
 dye*=1.-flankSkin*bands.y;
 // Diffuse pore contrast visible under the jaw and in skylight.
 let microTone=(.036*mottles.y+.106*(secondary.a-.5)+.175*(pore.a-.5))*fine;
 dye*=1.+flankSkin*cam.finish.y*(.011*mottles.x+microTone);
 dye=mix(dye,select(vec3f(.054,.034,.023),vec3f(.022,.012,.008),leon)*(.76+.57*irregular),sat((.725+.2*irregular)*follicles+.393*browBand));
 dye=mix(dye,select(vec3f(.099,.029,.015),vec3f(.014,.009,.007),leon),hair);
 let ala=vec2f(abs(s.x+select(-.7,.85,leon))-select(9.14,12.41,leon),s.y+select(39.8,42.22,leon));
 let port=ala/vec2f(select(7.7,10.,leon),select(5.5,6.7,leon));
 let corrected=1.-smoothstep(.56,1.28,length(port));
 let transition=max(smoothstep(.003,.084,passage),corrected*mask);
 dye=mix(dye,complexion*vec3f(.968,.89,.86)*(1.+irregular*.124),transition*.927);
 dye=mix(dye,complexion*vec3f(.78,.422,.393)*(.94+.132*irregular),mucosa);
 let damp=film*(1.-.85*lid)*(1.-mucosa)*(.997-.28*flankSkin);
 let oil=sat((.092+.825*tzone+.194*flankSkin+.026*pinna)*(.57+.71*pore.a)+damp*.65+.26*red+.36*inner);
 let oral=bell((f.chart.z-4.)/19.)*bell(x/36.)*mask;
 // The lower eyelid screens the steep, upward-facing side of the
 // infraorbital crease. Broaden sub-pixel highlights as the lid bunches.
 let zone=smoothstep(13.,24.,x)*(1.-smoothstep(46.,58.,x))*
  smoothstep(-21.,-12.,s.y)*(1.-smoothstep(-9.,-4.,s.y))*mask;
 let compression=mix(cam.expression.z,cam.expression.w,smoothstep(-6.,6.,s.x));
 let foldGloss=zone*(.37+.63*smoothstep(.04,.44,compression));
 let steep=smoothstep(.08,.51,length(fwidth(b)));
 let cavity=smoothstep(.003,.22,abs(b.y))*.81+.18*steep;
 let screen=1.-.94*foldGloss*min(1.,.51+cavity);
 let width=clamp(.557+.17*foldGloss+.064*oral-.116*oil-.042*red-.019*inner+.044*pores+.137*lipCavity-.138*(pore.a-.5)+localDetail.w,.321,.78);
 let incident=mix(access,1.,.117+.206*lid);
 let shadeN=normalize(mix(mix(b,n,.637),vec3f(0.,.04,1.),.272*lid));
 let skinLight=softLight(p,shadeN,L,incident,mix(ao,1.,.134*lid),filtered);
 let local=lampDiffuse(shadeN,bulb,true)*(.38+.62*ao);
 let depth=skinLight+local;
 let stock=cam.room.z;
 let fill=(vec3f(.023,.017,.013)*lid+vec3f(.017,.009,.007)*mask)*stock;
 let warm=vec3f(.104,.032,.015)*pow(1.-sat(dot(b,V)),2.)*(.44+sat(dot(-b,L)));
 let surface=gloss(n,V,L,width,.028);
 let coat = gloss(wet,V,L,clamp(.409-.079*damp-.023*inner-.058*drops.z,.205,.48),.024);
 let glazing=.074+.337*oil+.317*red+.16*inner+.91*damp+.55*drops.z;
 let localSpec=lampGloss(n,V,bulb,width,.028)*.97+glazing*lampGloss(wet,V,bulb,.313,.024);
 let glint=filtered*(surface*.936+glazing*coat*1.06)*cam.room.y*access*(.229+.771*ao)*(1.-.76*hair);
 let scatter=stock*(warm+vec3f(.23,.038,.023)*f.aux.z*sat(dot(-b,L)));
 let diffuse=dye*vec3f(.99,.981,.957)*(depth+scatter+fill)*(1.-.079*film)*mix(vec3f(1.),vec3f(.792,.749,.711),red);
 let moisture=red*(.031+.069*inner)*max(0.,dot(wet,normalize(V+L)));
 let grazing=pow(1.-sat(dot(n,V)),2.);
 let sideLight=vec3f(.096,.117,.146)*grazing*max(0.,dot(n,normalize(vec3f(.81,.21,-.5))));
 let reflection=.018*pow(1.-sat(dot(n,V)),3.)*vec3f(.81,.88,.994)*ao;
 let occlusion=1.-min(.438,.373*pores+.473*lipCavity);
 let nearWindow=normalize(hallRay(vec3f(.35,.514,1.)));
 let roomReflect=worldNormal(reflect(-V,n));
 let paneVisible=smoothstep(.162,.729,roomReflect.x)*smoothstep(-.156,.51,roomReflect.y);
 let wideSheen=paneVisible*(.016+.033*oil+.017*damp)+.009*max(0.,roomReflect.y);
 let vertical=gloss(n,V,nearWindow,mix(.51,.369,sat(.47*oil+.47*red+.48*damp)),.032);
 let window=((.24+.311*red+.41*inner+.42*film)*vertical+wideSheen)*(.25+.75*ao)*(1.-hair)*stock;
 let daylight=solar(p,b)*gloss(n,V,hallRay(sunRay),width,.028)*vec3f(1.27,1.09,.93);
 let glass=probeSpec(worldNormal(n),worldNormal(V),width,vec3f(.026))*(.21+.79*ao)*(1.-hair);
 let coatWidth=clamp(.416-.092*oil-.081*damp+.44*localDetail.w+.073*mottles.y*flankSkin,.214,.48);
 let clear=probeSpec(worldNormal(wet),worldNormal(V),coatWidth,vec3f(.03))*(.21+.79*ao)*(1.-hair);
 let poreShade=1.-min(.84,1.22*localDetail.y);
 let softLip=mix(1.,.51,oral)*(1.-.27*red*corner)*(1.-.57*bell((y+45.)/6.)*bell(x/24.)*mask);
 let underJaw = bell((y+106.)/34.)*smoothstep(-.07,.72,-b.y);
 let flank=(1.-.651*bell((y+101.)/41.)*(1.-sat(dot(V,b))))*(1.-.528*underJaw);
 let above=screen*flank*softLip*(glass*.97+clear*glazing+daylight+localSpec*ao+window*vec3f(.88,.943,1.)+reflection*stock+vec3f(1.27,1.24,1.21)*glint+sideLight*stock)*occlusion*ambient+moisture*.123*stock*ambient;
 let fibreShade=1.-.171*follicles-.213*browBand;
 let attenuation=clamp(f.paint.y,.598,1.126)*(.984+.036*capillary);
 let blood=complexion*vec3f(.087,.032,.021)*smoothstep(.424,2.65,passage);
 let subsurface=blood+diffuse*occlusion*attenuation*fibreShade*(1.-(.51+.367*flankSkin)*cells.y)*(1.-.171*underJaw);
 let depthMM=dot(actorEye()-p,labInverse(cam.toward.xyz));
 let part=i32(round(cam.finish.w));
 if(part!=0){
  let debug=array<vec3f,9>(vec3f(0.),pigment,b*.45+.45,
    .4+(n-b)*2.,vec3f(ao),vec3f(access),dye*occlusion,above*4.,vec3f(.64-1.6*localDetail.y))[part];
  return Layers(vec4f(.0,.0,.0,depthMM),vec4f(debug,1.));
 }
 return Layers(vec4f(subsurface*openSky,depthMM),vec4f(above*fibreShade*poreShade*openSky*(1.-.55*mucosa),1.));
}
`
