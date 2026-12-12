// Living grass understory. A compute pass grows clumps on a world-locked
// jittered grid around the camera from the baked habitat field, culls them to
// the view and thins blades with distance while widening the survivors so the
// projected leaf area stays constant (coverage-preserving LOD). Two indirect
// strip draws shade the blades in the lit pass with the scene's sun shadows,
// sky probe and crown visibility.
import { globals, lighting } from '../engine/shaders.js';
import { frustumPlanes } from '../engine/math.js';

const NEAR_SEGMENTS = 7, FAR_SEGMENTS = 3;
const CAP_NEAR = 220000, CAP_FAR = 720000;
import { GRASS_RADIUS as RADIUS, GRASS_NEAR_SPLIT, GRASS_FAR, GRASS_FAR_FADE, GRASS_BLEND } from './constants.js';
import { grassCoverShader } from './field.js';
const PITCH = .12, NEAR_DIST = 6.5, FAR_PITCH = .6;

const hashWGSL = /* wgsl */ `
fn pcg(v:u32)->u32 {
  let s=v*747796405u+2891336453u;
  let w=((s>>((s>>28u)+4u))^s)*277803737u;
  return (w>>22u)^w;
}
fn u01(h:u32)->f32 {return f32(h>>8u)*(1.0/16777216.0);}
`;

const bladeStruct = /* wgsl */ `
struct Blade { a:vec4f, b:vec4u }
`;

const computeShader = hashWGSL + bladeStruct + /* wgsl */ `
struct Params { planes:array<vec4f,6>, eye:vec4f, field:vec4f, grid:vec4f, lod:vec4f, grid2:vec4f, far:vec4f }
@group(0) @binding(0) var<uniform> P:Params;
@group(0) @binding(1) var densityTex:texture_2d<f32>;
@group(0) @binding(2) var heightTex:texture_2d<f32>;
@group(0) @binding(3) var<storage,read_write> blades:array<Blade>;
@group(0) @binding(4) var<storage,read_write> counters:array<atomic<u32>,4>;
@group(0) @binding(5) var<storage,read_write> args:array<u32,8>;
@group(0) @binding(6) var exclusionTex:texture_2d<u32>;

fn rootExcluded(xz:vec2f)->bool {
  let cell=vec2i(round((xz+P.field.x)/P.field.z));
  return textureLoad(exclusionTex,cell,0).x!=0u;
}

fn bilinear(t:texture_2d<f32>,p:vec2f)->vec4f {
  let size=vec2i(textureDimensions(t));
  let q=clamp(p,vec2f(0),vec2f(size-1)-.001);
  let i=vec2i(floor(q)); let f=q-floor(q);
  let a=textureLoad(t,i,0); let b=textureLoad(t,i+vec2i(1,0),0);
  let c=textureLoad(t,i+vec2i(0,1),0); let d=textureLoad(t,i+vec2i(1,1),0);
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
fn habitat(xz:vec2f)->vec4f {return bilinear(densityTex,(xz+P.field.x)/P.field.y);}
fn ground(xz:vec2f)->f32 {return bilinear(heightTex,(xz+P.field.x)/P.field.z).x;}
fn visible(c:vec3f,r:f32)->bool {
  for(var k=0u;k<6u;k++){ if(dot(P.planes[k].xyz,c)+P.planes[k].w < -r){return false;} }
  return true;
}
fn vnoise(p:vec2f,seed:u32)->f32 {
  let i=vec2i(floor(p)); let f=p-floor(p); let u=f*f*(3.0-2.0*f);
  var h=array<f32,4>(
    u01(pcg((bitcast<u32>(i.x)*0x9e3779b1u)^pcg(bitcast<u32>(i.y)^seed))),
    u01(pcg((bitcast<u32>(i.x+1)*0x9e3779b1u)^pcg(bitcast<u32>(i.y)^seed))),
    u01(pcg((bitcast<u32>(i.x)*0x9e3779b1u)^pcg(bitcast<u32>(i.y+1)^seed))),
    u01(pcg((bitcast<u32>(i.x+1)*0x9e3779b1u)^pcg(bitcast<u32>(i.y+1)^seed))));
  return mix(mix(h[0],h[1],u.x),mix(h[2],h[3],u.x),u.y);
}
// A clump is a set of leaves sharing a base disc: one tiller of the sward
// or one tussock. Kinds: 0 fine sod grass (Agrostis/Festuca), 1 wavy
// hair-grass (Deschampsia flexuosa), 2 broad shade grass (Calamagrostis),
// 3 flowering culm with its panicle branches, 4 basal leaf sheath.
struct Clump { center:vec2f, radius:f32, count:u32, kind:u32, length:f32, width:f32, seed:u32, culms:u32, dead:f32, shade:f32, density:f32, tone:f32, sheaths:u32, sheath:f32, pressed:f32 }
struct Leaf { base:vec3f, yaw:f32, len:f32, width:f32, tilt:f32, bend:f32, twist:f32, dead:f32, young:f32, ao:f32, kind:f32, tip:f32 }
var<private> eyeDistance:f32;
var<private> pixelSize:f32;
var<private> fadeScale:f32;
fn keepOf(h:u32,width:f32)->f32 {
  // Coverage-preserving thinning: a leaf of width w covers w/(a d) pixels.
  return clamp(width/(P.lod.w*pixelSize),0.0,1.0);
}
fn leafOf(c:Clump,j:u32)->Leaf {
  var l:Leaf;
  let hb=pcg(c.seed+j*0x9e3779b9u);
  let ra=u01(pcg(hb^17u)); let rr=u01(pcg(hb^19u));
  let culm=j>=c.count;
  let outer=select(sqrt(rr),.15*rr,culm);
  let ang=6.2831853*ra;
  let xz=c.center+vec2f(cos(ang),sin(ang))*c.radius*outer;
  l.base=vec3f(xz.x,ground(xz)-.006+c.sheath*mix(.35,.85,u01(pcg(hb^61u)))*f32(!culm),xz.y);
  l.yaw=ang+(u01(pcg(hb^23u))-.5)*select(1.2,2.4,c.kind==0u);
  l.width=c.width*mix(.75,1.25,u01(pcg(hb^11u)));
  l.len=c.length*mix(.55,1.15,u01(pcg(hb^29u)))*mix(1.0,.8,outer*f32(c.kind==1u));
  let isDead=u01(pcg(hb^31u))<c.dead*mix(.35,1.3,outer);
  // Young inner leaves stand; older outer leaves arch outward and lie down.
  l.tilt=mix(.06,.80,outer)*mix(.6,1.2,u01(pcg(hb^37u)));
  l.bend=mix(.3,1.6,u01(pcg(hb^41u)))*mix(.6,1.2,outer);
  if(c.kind==1u){l.bend*=1.5;}
  if(c.kind==2u){l.bend=mix(1.1,2.3,u01(pcg(hb^41u))); l.tilt+=.15;}
  l.bend*=1.0+.5*c.shade;
  l.kind=f32(c.kind);
  if(isDead){l.tilt+=.35; l.bend*=1.35; l.len*=mix(.55,.95,u01(pcg(hb^43u)));}
  if(culm){
    // Flowering stalk: thin, nearly straight, taller than the leaves.
    l.kind=3.0; l.len=c.length*mix(1.7,2.6,u01(pcg(hb^29u))); l.width=.0007;
    l.tilt=mix(.03,.30,u01(pcg(hb^37u))); l.bend=mix(.05,.55,u01(pcg(hb^41u)));
  }
  if(c.pressed>0.0){
    // Flatten surviving leaves toward the soil. Keep their short bases
    // rooted while the traffic-damaged blade lies across nearby earth.
    l.tilt=mix(l.tilt,1.30,c.pressed); l.bend=mix(l.bend,.25,c.pressed);
  }
  l.len*=fadeScale;
  l.twist=u01(pcg(hb^59u));
  l.dead=select(0.0,1.0,isDead);
  l.young=select(1.0-outer,0.0,isDead);
  l.ao=mix(mix(.25,.6,1.0-c.density),1.0,.35*(1.0-outer));
  l.tip=select(0.0,u01(pcg(hb^47u)),u01(pcg(hb^53u))<.35);
  return l;
}
fn arcEnd(l:Leaf,s:f32)->vec3f {
  let dir=vec3f(cos(l.yaw),0,sin(l.yaw)); let k=l.bend*s;
  var h:f32; var v:f32;
  if(abs(l.bend)<.001){h=l.len*s*sin(l.tilt); v=l.len*s*cos(l.tilt);}
  else {h=l.len*(cos(l.tilt)-cos(l.tilt+k))/l.bend; v=l.len*(sin(l.tilt+k)-sin(l.tilt))/l.bend;}
  return l.base+dir*h+vec3f(0,v,0);
}
fn store(o:u32,l:Leaf,keep:f32,tone:f32) {
  let widen=1.0/max(keep,.02);
  blades[o].a=vec4f(l.base,l.yaw);
  blades[o].b=vec4u(bitcast<u32>(l.len),bitcast<u32>(l.width*widen),
    pack4x8unorm(vec4f(l.tilt/1.5,l.bend/4.0,l.twist,tone)),
    pack4x8unorm(vec4f(l.dead,l.young,l.ao*mix(.62,1.0,sqrt(keep)),(l.kind+l.tip*.9)/8.0)));
}
const PANICLE=7u;
// Leaves, basal sheaths, then culms each followed by its panicle branches.
fn clumpTotal(c:Clump)->u32 {return c.count+c.sheaths+c.culms*(1u+PANICLE);}
fn emitLeaf(c:Clump,jj:u32,write:bool,o:ptr<function,u32>)->u32 {
  if(jj<c.count){
    let j=jj;
    // Cheap keep test first; the full leaf is only built when it survives.
    let hb=pcg(c.seed+j*0x9e3779b9u);
    let keep=keepOf(0u,c.width*mix(.75,1.25,u01(pcg(hb^11u))));
    if(!(u01(pcg(hb^13u))<keep || j==0u)){return 0u;}
    if(write){store(*o,leafOf(c,j),keep,c.tone); *o+=1u;}
    return 1u;
  }
  if(jj<c.count+c.sheaths){
    // Rolled sheaths bundle the tiller bases: short, wide, pale and upright.
    let k=jj-c.count;
    let hb=pcg(c.seed^(0x2545f491u+k*0x9e3779b9u));
    let w=mix(.0022,.0042,u01(pcg(hb^3u)))*select(1.0,.8,c.kind==1u);
    let keep=keepOf(0u,w);
    if(u01(pcg(hb^5u))>=keep){return 0u;}
    if(write){
      var l:Leaf;
      let ang=6.2831853*u01(pcg(hb^7u));
      let xz=c.center+vec2f(cos(ang),sin(ang))*c.radius*sqrt(u01(pcg(hb^9u)))*.8;
      l.base=vec3f(xz.x,ground(xz)-.012,xz.y); l.yaw=ang+(u01(pcg(hb^11u))-.5);
      l.len=(c.sheath*mix(.9,1.5,u01(pcg(hb^13u)))+.012)*fadeScale; l.width=w;
      l.tilt=mix(.02,.22,u01(pcg(hb^15u)))*select(1.0,2.0,c.sheaths>2u); l.bend=mix(.0,.35,u01(pcg(hb^17u)));
      l.twist=u01(pcg(hb^19u)); l.dead=select(0.0,1.0,u01(pcg(hb^21u))<c.dead*.5); l.young=0.0; l.ao=.55; l.kind=4.0; l.tip=0.0;
      store(*o,l,keep,c.tone); *o+=1u;
    }
    return 1u;
  }
  let j=jj-c.sheaths;
  let k=j-c.count; let stalk=k/(1u+PANICLE); let part=k%(1u+PANICLE);
  let l=leafOf(c,c.count+stalk);
  let keep=keepOf(0u,.0009);
  if(u01(pcg(c.seed^(0x632be5abu+stalk)))>=keep*1.6){return 0u;}
  if(part==0u){ if(write){store(*o,l,1.0,c.tone); *o+=1u;} return 1u; }
  // Panicle branch from the upper culm: short, spreading, fine.
  let hb=pcg(c.seed^(stalk*977u+part*131u));
  let at=mix(.62,1.0,f32(part-1u)/f32(PANICLE-1u));
  var p=l;
  p.base=arcEnd(l,at);
  p.yaw=l.yaw+6.2831853*u01(hb);
  p.len=l.len*mix(.06,.14,u01(pcg(hb^3u)))*(1.15-at*.6);
  p.width=.0005; p.tilt=mix(.35,1.1,u01(pcg(hb^5u))); p.bend=mix(.2,1.2,u01(pcg(hb^7u)));
  p.kind=3.0; p.tip=1.0;
  if(write){store(*o,p,1.0,c.tone); *o+=1u;}
  return 1u;
}
fn emitClump(c:Clump,write:bool,o:ptr<function,u32>)->u32 {
  var n=0u;
  let total=clumpTotal(c);
  for(var j=0u;j<total;j++){n+=emitLeaf(c,j,write,o);}
  return n;
}
// Sward height varies between neighbouring patches (grazing, soil depth,
// age): an uneven top instead of a mown hedge.
fn stature(xz:vec2f)->f32 {return .55+.55*vnoise(xz*.9,0x9b05688cu)+.35*vnoise(xz*.27,0x1f83d9abu);}
fn speciesAt(xz:vec2f,shade:f32)->vec3f {
  // Spatially coherent stands: weights for sod, hair-grass, broad grass.
  let a=vnoise(xz*.31,0x1234567u); let b=vnoise(xz*.23+7.1,0x7654321u);
  let desch=smoothstep(.35,.70,a+.35*shade);
  let broad=smoothstep(.55,.85,b)*smoothstep(.15,.6,shade);
  return vec3f(1.0-desch,desch,broad);
}
// More robust graminoids grow beside the hair-grass in open, tall habitat.
fn rankClump(initial:Clump,hab:vec4f,coarse:bool,group:f32)->Clump {
  var c=initial;
  let rank=smoothstep(.35,.76,hab.x)*smoothstep(.38,.60,hab.y)
           *(1.0-smoothstep(.38,.83,hab.w));
  if(rank<=0.0){return c;}
  // A minority of existing clumps carry taller, broader arching leaves,
  // beside short wavy hair-grass. Vegetative height and the panicle reach
  // follow the local growth knob. Keep all existing anchors and stem counts.
  let cohort=rank*smoothstep(.23,.71,.42*u01(pcg(c.seed^59u))+.58*group);
  // D5 stature already varies height by patch: the measured G8 gain
  // (1.0 / 1.35) is tempered to 0.6 / 0.8 so the two do not compound.
  let lengthGain=select(.6,.8,coarse);
  c.length*=1.0+cohort*lengthGain;
  c.width=mix(c.width,max(c.width,.0024+.0019*group),cohort);
  c.dead=min(.90,c.dead+cohort*.22);
  return c;
}
fn tiller(cell:vec2i,t:u32,h:u32,hab:vec4f)->Clump {
  var c:Clump;
  let th=pcg(h^(t*0x27d4eb2du+101u));
  c.center=(vec2f(cell)+vec2f(u01(pcg(th^1u)),u01(pcg(th^2u))))*P.grid.w;
  let sp=speciesAt(c.center,hab.w);
  let r=u01(pcg(th^3u));
  c.kind=select(0u,1u,r<sp.y);
  if(u01(pcg(th^4u))<sp.z*.6){c.kind=2u;}
  let size=(.70+.90*hab.y)*stature(c.center);
  let vigor=.45+.55*u01(pcg(th^5u));
  c.radius=.006;
  c.count=select(select(3u,4u,r>.5),2u,c.kind==2u)+u32(3.0*vigor*u01(pcg(th^6u)));
  if(c.kind==0u){c.length=mix(.07,.18,vigor)*size; c.width=mix(.0018,.0038,r);}
  if(c.kind==1u){c.length=mix(.09,.21,vigor)*size; c.width=mix(.0007,.0011,r);}
  if(c.kind==2u){c.length=mix(.18,.36,vigor)*size; c.width=mix(.0035,.0065,r);}
  c.seed=th; c.culms=0u; c.dead=hab.z*.7; c.shade=hab.w; c.density=hab.x;
  c.tone=u01(pcg(h^9u));
  c=rankClump(c,hab,false,sp.y);
  c.sheaths=1u; c.pressed=1.0-smoothstep(.062,.16,hab.y);
  c.sheath=c.length*mix(.10,.22,u01(pcg(th^7u)))*(1.0-.8*c.pressed);
  return c;
}
fn tussock(cell:vec2i,h:u32,hab:vec4f)->Clump {
  var c:Clump;
  c.center=(vec2f(cell)+vec2f(u01(pcg(h^1u)),u01(pcg(h^2u))))*P.grid.w*4.0;
  let r=u01(pcg(h^3u)); let vigor=.6+.4*u01(pcg(h^5u));
  let size=(.70+.90*hab.y)*stature(c.center);
  c.kind=1u; c.radius=mix(.025,.06,r); c.count=u32(mix(45.0,110.0,r*vigor));
  c.length=mix(.12,.24,vigor)*size; c.width=mix(.0008,.0012,r);
  c.seed=h; c.dead=min(1.0,hab.z*1.3+.08); c.shade=hab.w; c.density=hab.x; c.tone=u01(pcg(h^9u));
  c=rankClump(c,hab,true,clamp(.24+1.4*hab.z,0.0,1.0));
  c.sheaths=u32(mix(5.0,11.0,r)); c.pressed=1.0-smoothstep(.062,.16,hab.y); c.sheath=c.length*.12*(1.0-.8*c.pressed);
  // Flowering needs light.
  c.culms=u32(f32(u01(pcg(h^7u))<.75)*(1.0-hab.w)*mix(1.0,6.0,u01(pcg(h^8u)))*(1.0-c.pressed));
  return c;
}
@compute @workgroup_size(8,8) fn populate(@builtin(global_invocation_id) id:vec3u) {
  let n=u32(P.grid.z);
  if(id.x>=n || id.y>=n){return;}
  let cell=vec2i(i32(P.grid.x)+i32(id.x),i32(P.grid.y)+i32(id.y));
  let h=pcg((bitcast<u32>(cell.x)*0x9e3779b1u)^pcg(bitcast<u32>(cell.y)+0x7f4a7c15u));
  let mid=(vec2f(cell)+.5)*P.grid.w;
  if(any(abs(mid)>vec2f(P.field.x-.5))){return;}
  let hab=habitat(mid);
  if(hab.x<.01 || rootExcluded(mid)){return;}
  let y=ground(mid);
  eyeDistance=length(P.eye.xyz-vec3f(mid.x,y,mid.y));
  if(eyeDistance>P.lod.x+1.0){return;}
  pixelSize=P.field.w*max(eyeDistance,.05);
  fadeScale=1.0;
  // Hand cells over to the far layer between the split and the radius.
  if(u01(pcg(h^0x6a09e667u))<smoothstep(P.lod.y,P.lod.x,eyeDistance)){return;}
  // Tussocks live on a coarser lattice: every fourth cell in both axes.
  let coarse=all((cell&vec2i(3))==vec2i(0));
  var tus:Clump; var hasTussock=false;
  if(coarse){
    let ch=pcg(h^0x51ed270bu);
    let sp=speciesAt(mid,hab.w);
    hasTussock=u01(ch)<hab.x*mix(.10,.75,sp.y);
    if(hasTussock){
      tus=tussock(vec2i(floor(vec2f(cell)/4.0)),ch,hab);
      hasTussock=!rootExcluded(tus.center);
    }
  }
  // Tillers per cell follow density with metre- and decimetre-scale vigour.
  let vig=vnoise(mid*1.7,0x3c6ef372u)*.7+vnoise(mid*.45,0xa54ff53au)*.6;
  // A thin sward is clonal: shoots gather into small patches between bare
  // moss rather than standing one per cell. Same mean, clustered.
  let sparse=1.0-smoothstep(.15,.6,hab.x);
  let patchy=mix(1.0,2.8*smoothstep(.42,.78,vnoise(mid*3.1,0x7b2d4e91u)),sparse);
  let tillers=u32(floor(hab.x*10.0*vig*patchy+u01(pcg(h^0xdeadu))));
  let reach=1.0;
  if(!visible(vec3f(mid.x,y+.2,mid.y),reach)){return;}
  var o=0u;
  var kept=0u;
  for(var t=0u;t<tillers;t++){kept+=emitClump(tiller(cell,t,h,hab),false,&o);}
  if(hasTussock){kept+=emitClump(tus,false,&o);}
  if(kept==0u){return;}
  let near=eyeDistance<P.lod.z;
  let slot=atomicAdd(&counters[select(1u,0u,near)],kept);
  let cap=select(${CAP_FAR}u,${CAP_NEAR}u,near);
  if(slot+kept>cap){return;}
  o=select(${CAP_NEAR}u,0u,near)+slot;
  for(var t=0u;t<tillers;t++){emitClump(tiller(cell,t,h,hab),true,&o);}
  if(hasTussock){emitClump(tus,true,&o);}
}

// Far layer: an analytic sample of the same sward. The expected number of
// leaves that would survive coverage thinning in a cell is drawn directly.
@compute @workgroup_size(8,8) fn populateFar(@builtin(global_invocation_id) id:vec3u) {
  let n=u32(P.grid2.z);
  if(id.x>=n || id.y>=n){return;}
  let cell=vec2i(i32(P.grid2.x)+i32(id.x),i32(P.grid2.y)+i32(id.y));
  let h=pcg((bitcast<u32>(cell.x)*0x85ebca77u)^pcg(bitcast<u32>(cell.y)+0x3c6ef372u));
  let mid=(vec2f(cell)+.5)*P.grid2.w;
  if(any(abs(mid)>vec2f(P.field.x-.5))){return;}
  let hab=habitat(mid);
  if(hab.x<.01){return;}
  let y=ground(mid);
  eyeDistance=length(P.eye.xyz-vec3f(mid.x,y,mid.y));
  if(eyeDistance<P.lod.y-1.0 || eyeDistance>P.far.x){return;}
  if(u01(pcg(h^0x6a09e667u))>=smoothstep(P.lod.y,P.lod.x,eyeDistance)){return;}
  fadeScale=1.0-smoothstep(P.far.y,P.far.x,eyeDistance);
  if(fadeScale<.1){return;}
  if(!visible(vec3f(mid.x,y+.2,mid.y),P.grid2.w*.75+.4)){return;}
  // Wider, fewer far leaves: the minimum width grows with distance.
  pixelSize=P.field.w*eyeDistance*(1.0+1.2*smoothstep(P.lod.x,P.far.x,eyeDistance));
  let vig=vnoise(mid*.45,0xa54ff53au)*.6+.35;
  let keep=clamp(.0024/(P.far.w*pixelSize),0.0,1.0);
  let lambda=2000.0*hab.x*vig*P.grid2.w*P.grid2.w*keep;
  let count=u32(floor(lambda+u01(pcg(h^0xb5297a4du))));
  if(count==0u){return;}
  let slot=atomicAdd(&counters[1],count);
  if(slot+count>${CAP_FAR}u){return;}
  var o=${CAP_NEAR}u+slot;
  let size=(.70+.90*hab.y)*stature(mid);
  for(var b=0u;b<count;b++){
    let hb=pcg(h+b*0x9e3779b9u);
    var c:Clump;
    let xz=(vec2f(cell)+vec2f(u01(pcg(hb^1u)),u01(pcg(hb^2u))))*P.grid2.w;
    let sp=speciesAt(xz,hab.w);
    let r=u01(pcg(hb^3u));
    c.kind=select(0u,1u,r<sp.y);
    if(u01(pcg(hb^4u))<sp.z*.6){c.kind=2u;}
    let vigor=.55+.45*u01(pcg(hb^5u));
    c.center=xz; c.radius=.02; c.count=1u;
    if(c.kind==0u){c.length=mix(.07,.18,vigor)*size; c.width=.0028;}
    if(c.kind==1u){c.length=mix(.09,.21,vigor)*size; c.width=.0010;}
    if(c.kind==2u){c.length=mix(.18,.36,vigor)*size; c.width=.005;}
    c.seed=hb; c.dead=hab.z*.7; c.shade=hab.w; c.density=hab.x; c.tone=u01(pcg(hb^9u)); c.sheath=0.0;
    // Slots are already reserved: a root on a solid footprint or pit floor
    // is stored as a zero-length, zero-width (degenerate) leaf.
    if(rootExcluded(xz)){c.length=0.0; c.width=0.0;}
    let l=leafOf(c,0u);
    store(o,l,clamp(l.width/(P.far.w*pixelSize),0.0,1.0),c.tone);
    o++;
  }
}
@compute @workgroup_size(1) fn finalize() {
  args[0]=${2 * (NEAR_SEGMENTS + 1)}u; args[1]=min(atomicLoad(&counters[0]),${CAP_NEAR}u); args[2]=0u; args[3]=0u;
  args[4]=${2 * (FAR_SEGMENTS + 1)}u; args[5]=min(atomicLoad(&counters[1]),${CAP_FAR}u); args[6]=0u; args[7]=0u;
}`;

const renderShader = farCanopy => globals + lighting + grassCoverShader(farCanopy) + hashWGSL + bladeStruct + /* wgsl */ `
@group(1) @binding(6) var leafSampler:sampler;
override SEGMENTS:u32 = 7u;
override BASE:u32 = 0u;
@group(3) @binding(0) var<storage,read> blades:array<Blade>;
struct GrassVarying {
  @builtin(position) clip:vec4f,
  @location(0) world:vec3f, @location(1) normal:vec3f,
  @location(2) @interpolate(flat) color:vec3f,
  @location(3) along:vec2f,
  @location(4) @interpolate(flat) params:vec4f,
  @location(5) height:f32,
}
fn bladeFrame(theta:f32,dir:vec3f)->mat2x3f {
  // Tangent and adaxial normal of a leaf arching in the vertical plane of dir.
  let t=vec3f(dir.x*sin(theta),cos(theta),dir.z*sin(theta));
  let n=vec3f(-dir.x*cos(theta),sin(theta),-dir.z*cos(theta));
  return mat2x3f(t,n);
}
@vertex fn bladeVertex(@builtin(vertex_index) vi:u32,@builtin(instance_index) ii:u32)->GrassVarying {
  let blade=blades[ii+BASE];
  let base=blade.a.xyz; let yaw=blade.a.w;
  let len=bitcast<f32>(blade.b.x); let width=bitcast<f32>(blade.b.y);
  let shape=unpack4x8unorm(blade.b.z); let look=unpack4x8unorm(blade.b.w);
  let tilt=shape.x*1.5; var bend=shape.y*4.0; let twist=(shape.z-.5)*1.4;
  let seg=vi>>1u; let side=f32(vi&1u)*2.0-1.0;
  let s=f32(seg)/f32(SEGMENTS);
  var dir=vec3f(cos(yaw),0,sin(yaw));
  // Travelling gusts bend the leaf about its base; the response grows with
  // length. Static at t=0 apart from the rest pose.
  let t=frame.eyeTime.w;
  let gust=.5+.5*sin(dot(base.xz,vec2f(.43,.27))-1.7*t)*sin(dot(base.xz,vec2f(-.11,.37))-.6*t+shape.z*3.0);
  let windDir=normalize(vec3f(.69,0,.39));
  let push=(.10+.22*gust)*min(1.0,len/.25)*select(1.0,.0,t==0.0);
  let along=dot(dir,windDir);
  bend+=push*along*2.0;
  let sideways=push*(windDir-dir*along);
  // Constant-curvature arc: exact length, analytic position.
  let k=bend*s;
  var horiz:f32; var vert:f32;
  if(abs(bend)<.001){horiz=len*s*sin(tilt); vert=len*s*cos(tilt);}
  else {horiz=len*(cos(tilt)-cos(tilt+k))/bend; vert=len*(sin(tilt+k)-sin(tilt))/bend;}
  var p=base+dir*horiz+vec3f(0,vert,0)+sideways*len*s*s;
  // Keep drooping tips above the soil.
  p.y=max(p.y,base.y+.004+.002*s);
  let tn=bladeFrame(tilt+k,dir);
  let tw=twist*s;
  let across=normalize(cross(tn[0],tn[1])*cos(tw)+tn[1]*sin(tw));
  let normal=normalize(cross(across,tn[0]));
  let sheath=look.w*8.0>=3.99;
  // Leaf outline: narrow base, broadest at a quarter, acuminate tip. A
  // sheath is a rolled tube open at the top.
  var profile=select(mix(.55,1.0,smoothstep(0.0,.22,s))*pow(max(0.0,1.0-s),.72),0.0,seg==SEGMENTS);
  if(sheath){profile=mix(1.0,.7,s);}
  var w=width*profile;
  // At least about half a pixel wide so tips do not shimmer.
  let pixel=2.0*frame.up.w/frame.screen.y*length(p-frame.eyeTime.xyz);
  w=max(w,.45*pixel*select(1.0,0.0,seg==SEGMENTS && !sheath));
  // Culms and panicle branches are far thinner than a pixel beyond a few
  // metres; drawn at the half-pixel floor they break into dotted lines.
  // Keep a coverage-preserving random subset and draw those a pixel wide.
  let code=look.w*8.0;
  if(code>=2.99 && code<3.99){
    let pixel0=2.0*frame.up.w/frame.screen.y*length(base-frame.eyeTime.xyz);
    let keepC=clamp(width/(.9*pixel0),0.0,1.0);
    if(shape.z>keepC){w=0.0; p=base;}
    else {w=max(w,width/keepC*select(1.0,.3,seg==SEGMENTS));}
  }
  // Blades brushing the lens (a camera inside tall grass) would fill the
  // frame as flat ribbons; thin them away inside about 0.2 m of the eye.
  w*=smoothstep(.07,.22,length(p-frame.eyeTime.xyz));
  // Excluded far roots are stored with zero length: draw nothing.
  w*=f32(len>0.0);
  // Folded (keeled) leaf: edges lift and their normals turn toward the midrib.
  let fold=select(.35,.9,sheath);
  p+=across*side*w*.5+normal*w*fold*.5;
  var o:GrassVarying;
  o.world=p;
  o.clip=frame.viewProjection*vec4f(p,1);
  o.normal=normalize(normal-across*side*fold);
  o.along=vec2f(s,side);
  o.params=vec4f(look.x,look.y,look.z,look.w*8.0);
  o.height=p.y-base.y;
  o.color=vec3f(shape.w,len,width);
  return o;
}
@fragment fn bladeFragment(i:GrassVarying,@builtin(front_facing) front:bool)->@location(0) vec4f {
  let s=i.along.x;
  let dead=i.params.x; let young=i.params.y; let aoBase=i.params.z;
  let kind=floor(i.params.w+.004); let tipBrown=fract(i.params.w+.004)/.9;
  let tone=i.color.x;
  // Linear albedos measured for green grass leaves and straw (reflectance
  // peak ~0.13 at 550 nm, red/blue ~0.05/0.035; straw ~0.3).
  var live=vec3f(.060,.098,.030);
  if(kind==1.0){live=vec3f(.066,.110,.028);}
  if(kind==2.0){live=vec3f(.048,.088,.028);}
  if(kind==3.0){live=vec3f(.16,.13,.10);}
  if(kind==4.0){live=mix(vec3f(.085,.055,.045),vec3f(.12,.13,.065),smoothstep(.1,.8,s));}
  live*=mix(.82,1.15,tone);
  // Stand-level hue: yellower and bluer swards in metre-scale patches.
  let stand=grassStandTone(i.world.xz);
  live*=mix(vec3f(.90,1.0,1.10),vec3f(1.14,1.04,.82),stand);
  live=mix(live,vec3f(.10,.15,.04),young*.35);
  // Pale sheath at the base, browned tips on some older leaves.
  live=mix(vec3f(.20,.19,.11),live,smoothstep(.0,.12,s));
  live=mix(live,vec3f(.19,.14,.075),tipBrown*smoothstep(.72,.98,s));
  let straw=vec3f(.30,.24,.135)*mix(.75,1.15,tone);
  var albedo=mix(live,straw,dead);
  var n=normalize(i.normal);
  if(!front){n=-n;}
  // Unresolved sward: far blades take the turf's mean reflectance and a
  // canopy-top normal, matching the tinted soil they fade into.
  let hab=grassHabitatAt(i.world.xz);
  let far=smoothstep(${GRASS_BLEND.toFixed(1)},${GRASS_FAR.toFixed(1)},length(i.world-frame.eyeTime.xyz));
  albedo=mix(albedo,grassMass(hab,i.world.xz),.75*far);
  n=normalize(mix(n,vec3f(0,1,0),.65*far));
  // Leaves above shade the lower sward: attenuate sun with depth below the
  // local sward top (Beer-Lambert in the leaf density) and darken ambient.
  let top=(.05+.22*hab.y)*(.45+.55*hab.x);
  let depth=clamp(1.0-i.height/top,0.0,1.0);
  // Blades converge on the turf's aggregate shading (swardShade) over the
  // same distances, so resolved and unresolved sward keep one value.
  let eyeD=length(i.world-frame.eyeTime.xyz);
  let agg=swardShade(hab.x,eyeD); let conv=smoothstep(1.5,9.0,eyeD);
  let sun=mix(exp(-2.6*hab.x*depth),agg.x,conv);
  let ao=mix(mix(aoBase,1.0,smoothstep(.0,.7,s))*mix(1.0,.6,hab.x*depth),agg.y,conv);
  let rough=mix(select(.62,.46,front),.78,dead);
  let surf=Surface(albedo,n,rough,ao,(1.0-dead)*(1.0-.7*far),1.0,sun);
  let radiance=shade(surf,i.world,n,false,true);
  return vec4f(atmosphere(radiance,i.world),1.0);
}`;

async function compile(device, label, code) {
  const module = device.createShaderModule({label, code});
  const info = await module.getCompilationInfo();
  for (const m of info.messages) if (m.type === 'error') console.error(label + ':' + m.lineNum + ':' + m.linePos + ' ' + m.message);
  return module;
}
export class GrassSystem {
  static async create(renderer, field) {
    const self = new GrassSystem();
    const d = self.device = renderer.device;
    self.renderer = renderer; self.field = field;
    const texture = (label, format, size, data, bytes) => {
      const t = d.createTexture({label, size: [size, size], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST});
      d.queue.writeTexture({texture: t}, data, {bytesPerRow: size * bytes}, [size, size]);
      return t;
    };
    self.density = texture('Grass habitat', 'rgba8unorm', field.densitySize, field.density, 4);
    self.height = texture('Grass ground height', 'r32float', field.heightSize, field.height, 4);
    self.exclusions = texture('Grass solid footprints', 'r8uint', field.exclusions ? field.heightSize : 1, field.exclusions ?? new Uint8Array(1), 1);
    self.blades = d.createBuffer({label: 'Grass blades', size: (CAP_NEAR + CAP_FAR) * 32, usage: GPUBufferUsage.STORAGE});
    self.counters = d.createBuffer({label: 'Grass counters', size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST});
    self.args = d.createBuffer({label: 'Grass draws', size: 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT});
    self.params = d.createBuffer({label: 'Grass view', size: 192, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
    const cm = await compile(d, 'Grass population', computeShader);
    const layout = d.createBindGroupLayout({label: 'Grass population', entries: [
      {binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: {type: 'uniform'}},
      {binding: 1, visibility: GPUShaderStage.COMPUTE, texture: {sampleType: 'float'}},
      {binding: 2, visibility: GPUShaderStage.COMPUTE, texture: {sampleType: 'unfilterable-float'}},
      {binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: {type: 'storage'}},
      {binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: {type: 'storage'}},
      {binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: {type: 'storage'}},
      {binding: 6, visibility: GPUShaderStage.COMPUTE, texture: {sampleType: 'uint'}}]});
    const pl = d.createPipelineLayout({bindGroupLayouts: [layout]});
    [self.populate, self.populateFar, self.finalize] = await Promise.all([
      d.createComputePipelineAsync({label: 'Grow grass clumps', layout: pl, compute: {module: cm, entryPoint: 'populate'}}),
      d.createComputePipelineAsync({label: 'Grow far grass', layout: pl, compute: {module: cm, entryPoint: 'populateFar'}}),
      d.createComputePipelineAsync({label: 'Grass draw arguments', layout: pl, compute: {module: cm, entryPoint: 'finalize'}})]);
    self.computeGroup = d.createBindGroup({label: 'Grass population', layout, entries: [
      {binding: 0, resource: {buffer: self.params}}, {binding: 1, resource: self.density.createView()},
      {binding: 2, resource: self.height.createView()}, {binding: 3, resource: {buffer: self.blades}},
      {binding: 4, resource: {buffer: self.counters}}, {binding: 5, resource: {buffer: self.args}},
      {binding: 6, resource: self.exclusions.createView()}]});
    const bladeLayout = d.createBindGroupLayout({label: 'Grass blades', entries: [
      {binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {type: 'read-only-storage'}}]});
    self.drawGroup = d.createBindGroup({label: 'Grass blades', layout: bladeLayout, entries: [{binding: 0, resource: {buffer: self.blades}}]});
    const rm = await compile(d, 'Grass blades', renderShader(!!renderer.world.farCanopy));
    const rl = d.createPipelineLayout({bindGroupLayouts: [renderer.globalLayout, renderer.materialLayout, renderer.shadowLayout, bladeLayout]});
    const pipe = (label, constants) => d.createRenderPipelineAsync({label, layout: rl,
      vertex: {module: rm, entryPoint: 'bladeVertex', constants},
      fragment: {module: rm, entryPoint: 'bladeFragment', targets: [{format: 'rgba16float'}]},
      primitive: {topology: 'triangle-strip', cullMode: 'none'}, multisample: {count: 4},
      depthStencil: {depthWriteEnabled: true, depthCompare: 'greater', format: 'depth32float'}});
    [self.nearPipeline, self.farPipeline] = await Promise.all([
      pipe('Near grass blades', {SEGMENTS: NEAR_SEGMENTS, BASE: 0}),
      pipe('Far grass blades', {SEGMENTS: FAR_SEGMENTS, BASE: CAP_NEAR})]);
    self.data = new Float32Array(48);
    return self;
  }
  encode(ctx) {
    const {eye, vp} = ctx, r = this.renderer, f = this.field;
    const planes = frustumPlanes(vp);
    const data = this.data;
    planes.forEach((p, i) => data.set(p, 4 * i));
    data.set([...eye, ctx.time], 24);
    const pixelAngle = 2 * Math.tan(r.camera.fov * Math.PI / 360) / r.height;
    data.set([f.extent, f.densityStep, f.heightStep, pixelAngle], 28);
    const n = Math.ceil(2 * RADIUS / PITCH);
    const nf = Math.ceil(2 * GRASS_FAR / FAR_PITCH);
    data.set([Math.floor((eye[0] - RADIUS) / PITCH), Math.floor((eye[2] - RADIUS) / PITCH), n, PITCH], 32);
    data.set([RADIUS, GRASS_NEAR_SPLIT, NEAR_DIST, .75], 36);
    data.set([Math.floor((eye[0] - GRASS_FAR) / FAR_PITCH), Math.floor((eye[2] - GRASS_FAR) / FAR_PITCH), nf, FAR_PITCH], 40);
    data.set([GRASS_FAR, GRASS_FAR_FADE, 0, 1.8], 44);
    this.device.queue.writeBuffer(this.params, 0, data);
    const enc = ctx.encoder;
    enc.clearBuffer(this.counters);
    const pass = enc.beginComputePass({label: 'Grass population'});
    pass.setBindGroup(0, this.computeGroup);
    pass.setPipeline(this.populate);
    const groups = Math.ceil(n / 8);
    pass.dispatchWorkgroups(groups, groups);
    pass.setPipeline(this.populateFar);
    const farGroups = Math.ceil(nf / 8);
    pass.dispatchWorkgroups(farGroups, farGroups);
    pass.setPipeline(this.finalize);
    pass.dispatchWorkgroups(1);
    pass.end();
  }
  draw(pass, stats) {
    pass.setBindGroup(3, this.drawGroup);
    pass.setPipeline(this.nearPipeline);
    pass.drawIndirect(this.args, 0);
    pass.setPipeline(this.farPipeline);
    pass.drawIndirect(this.args, 16);
    stats.drawCalls += 2;
  }
}
