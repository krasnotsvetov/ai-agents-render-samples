export const rootPlateWGSL = /* wgsl */ `
fn rootPlateTile(uv:vec2f,tile:vec2f,dx:vec2f,dy:vec2f)->array<vec4f,2> {
  let span=496.0/1024.0;
  let at=(tile*512.0+8.0)/1024.0+fract(uv)*span;
  return array<vec4f,2>(textureSampleGrad(contactColor,leafSampler,at,2,dx*span,dy*span),
                        textureSampleGrad(contactDetails,leafSampler,at,2,dx*span,dy*span));
}
// One horizon's material: albedo, roughness, tangent normal XY, AO, height.
struct SoilSample {albedo:vec3f, rough:f32, n:vec3f, ao:f32, h:f32}
fn rootPlateProjected(world:vec3f,n:vec3f,tile:vec2f)->SoilSample {
  let w=pow(abs(n),vec3f(4.0));
  let weights=w/(w.x+w.y+w.z);
  var out=SoilSample(vec3f(0),0.0,vec3f(0),0.0,0.0);
  let scale=1.0/.62;
  for(var axis=0;axis<3;axis++) {
    let weight=weights[axis];
    if(weight<.02){continue;}
    var uv=select(select(world.xy,world.xz,axis==1),world.zy,axis==0)*scale;
    let t=rootPlateTile(uv,tile,dpdx(uv),dpdy(uv));
    let xy=t[1].rg*2.0-1.0;
    // Whiteout blend of the tangent normal into the projection axis.
    var tn=vec3f(xy,sqrt(max(.02,1.0-dot(xy,xy))));
    var nn:vec3f;
    let s=sign(n[axis]);
    if(axis==0){nn=vec3f(tn.z*s,tn.y,tn.x*s);}
    else if(axis==1){nn=vec3f(tn.x,tn.z*s,tn.y*s);}
    else {nn=vec3f(tn.x*s,tn.y,tn.z*s);}
    out.albedo+=t[0].rgb*weight; out.rough+=t[0].a*weight;
    out.n+=nn*weight; out.ao+=t[1].b*weight; out.h+=t[1].a*weight;
  }
  return out;
}
fn rootPlateSurface(i:Varying,n:vec3f)->Surface {
  if(i.uv.x>=2048.0) {
    // Bark from the mature spruce chart. The wetted root rind has dark
    // reddish fissures with a few pale abrasion marks on the crown.
    let uv=i.uv-vec2f(2048,0);
    let dx=dpdx(uv);let dy=dpdy(uv);
    let bark=textureSampleGrad(albedos,tileSampler,uv,0,dx,dy).rgb;
    let stats=textureSampleGrad(properties,tileSampler,uv,0,dx,dy);
    let xy=textureSampleGrad(normals,tileSampler,uv,0,dx,dy).xy*2.0-1.0;
    let basis=surfaceFrame(n,dpdx(i.world),dpdy(i.world),dx,dy);
    let ridge=clamp(dot(bark,vec3f(.21,.72,.07))/.14,.30,1.9);
    let rubbed=smoothstep(.57,.84,stats.b)*smoothstep(.38,.82,n.y);
    let rind=mix(vec3f(.066,.041,.023)*ridge,vec3f(.138,.100,.062)*ridge,rubbed*.6);
    return Surface(rind*i.rgb.r*mix(1.0,.62,i.rgb.g),normalize(basis*vec3f(xy*.56,1.0)),
      mix(.77,.52,i.rgb.g),mix(.63,.98,stats.r),0,1,1);
  }
  let depth=i.uv.x-1024.0;
  let wet=floor(i.uv.y)/8.0;
  let moss=clamp((fract(i.uv.y)-.01)/.98,0.0,1.0);
  let tone=i.rgb.r;
  // Horizons of a podzolized brown forest soil, with wavy boundaries.
  let mineral=rootPlateProjected(i.world,n,vec2f(0,0));
  let wave=.025*(mineral.h-.5)+.02*sin(i.world.x*9.0+i.world.z*7.0);
  let d=depth+wave;
  var s=mineral;
  // Each scan is renormalized by its measured mean (linear) to a horizon
  // reflectance, keeping its local contrast: bleached E, brown B, paler C.
  // Luminance only: per-channel ratios of a saturated scan amplify speckles.
  let L=vec3f(.2126,.7152,.0722);
  let grey=vec3f(clamp(dot(mineral.albedo,L)/dot(vec3f(.149,.075,.023),L),.25,2.5));
  let rust=grey*vec3f(.105,.066,.038);
  let ash=grey*vec3f(.16,.15,.13);
  let ochre=grey*vec3f(.15,.115,.068);
  var albedo=mix(ash,rust,smoothstep(.12,.17,d));
  albedo=mix(albedo,ochre,smoothstep(.40,.60,d));
  if(d<.14) {
    let humus=rootPlateProjected(i.world,n,vec2f(1,0));
    let a=1.0-smoothstep(.075,.11,d);
    albedo=mix(albedo,vec3f(.068,.048,.032)*clamp(dot(humus.albedo,L)/dot(vec3f(.104,.059,.029),L),.2,3.0),a);
    s.rough=mix(s.rough,humus.rough,a); s.n=normalize(mix(s.n,humus.n,a)); s.ao=mix(s.ao,humus.ao,a);
  }
  var organic=0.0;
  if(d<.03 || moss>.02) {
    let duff=rootPlateProjected(i.world,n,vec2f(1,1));
    let a=(1.0-smoothstep(.012,.03,d))*(1.0-moss);
    albedo=mix(albedo,mix(vec3f(.12,.08,.05)*clamp(dot(duff.albedo,L)/dot(vec3f(.342,.223,.139),L),.2,3.0),duff.albedo*.36,.35),a); organic=a;
    s.n=normalize(mix(s.n,duff.n,a)); s.rough=mix(s.rough,duff.rough,a);
    if(moss>.02) {
      let green=rootPlateProjected(i.world,n,vec2f(0,1));
      let g=smoothstep(.0,.35,moss+.5*(green.h-.5));
      albedo=mix(albedo,mix(vec3f(.058,.075,.024)*clamp(dot(green.albedo,L)/dot(vec3f(.202,.134,.034),L),.2,3.0),green.albedo*.38,.4),g); organic=max(organic,g);
      s.n=normalize(mix(s.n,green.n,g)); s.rough=mix(s.rough,green.rough,g); s.ao=mix(s.ao,green.ao,g);
    }
  }
  // Moist fresh soil darkens and becomes slightly glossier.
  albedo*=mix(1.0,mix(.62,.88,organic),wet);
  s.rough=mix(clamp(s.rough,.6,1.0),.62,wet*.5);
  return Surface(albedo*tone,normalize(s.n),s.rough,s.ao,0,1,1);
}
fn brownRotTissue(uv:vec2f,tint:vec3f,world:vec3f,n:vec3f)->Surface {
  // Cubical checking of brown-rotted wood: cracks across and along the
  // grain, block size 1-2.5 cm, cracks recessed and dark.
  let q=vec2f(-uv.x-1.0,uv.y)*vec2f(55.0,42.0);
  let row=floor(q.y);
  let jitter=fract(sin(row*12.9898)*43758.5453);
  let cell=vec2f(q.x+jitter*.7,q.y);
  let f=fract(cell); let id=floor(cell);
  let edge=min(min(f.x,1.0-f.x),min(f.y,1.0-f.y));
  let width=fwidth(q.x)+fwidth(q.y);
  let crack=1.0-smoothstep(.03,.03+width+.06,edge);
  let rnd=fract(sin(dot(id,vec2f(127.1,311.7)))*43758.5453);
  let height=(1.0-crack)*(.6+.4*rnd);
  let px=dpdx(world);let py=dpdy(world);
  let rx=cross(py,n);let ry=cross(n,px);
  let det=dot(px,rx);
  let slope=(rx*dpdx(height)+ry*dpdy(height))*.004/(select(-1.0,1.0,det>=0.0)*max(1e-14,abs(det)));
  let normal=normalize(n-slope*min(1.0,1.2/max(.001,length(slope))));
  let albedo=tint*mix(1.0,.25,crack)*(.85+.3*rnd);
  return Surface(albedo,normal,.88,mix(1.0,.45,crack),0,1,1);
}
`;
