import {globals,lighting} from '../engine/shaders.js';
import {FOLIAGE_COVERAGE_WGSL} from '../foliage-coverage.js';

// These opaque, packed meshes share the existing frame, daylight probe,
// stand extinction and cascade textures. Lit draws add a two-layer tissue atlas.
export const bushShader = /* wgsl */ `
diagnostic(off, derivative_uniformity);
`+globals+FOLIAGE_COVERAGE_WGSL+/* wgsl */ `
@group(1) @binding(6) var leafSampler:sampler;
@group(3) @binding(0) var tissueAtlas:texture_2d_array<f32>;
`+lighting+/* wgsl */ `
struct PlantInput {
  @location(0) p:vec3f, @location(1) nSky:vec4f, @location(2) uv:vec2f,
  @location(3) tint:vec4f, @location(4) mat:u32,
  @location(5) a:vec4f, @location(6) b:vec4f, @location(7) c:vec4f, @location(8) d:vec4f,
  @location(10) props:vec4f,
}
struct PlantVertex {
  @builtin(position) @invariant clip:vec4f,
  @location(0) @interpolate(perspective,centroid) p:vec3f,
  @location(1) @interpolate(perspective,centroid) n:vec3f,
  @location(2) @interpolate(perspective,centroid) uv:vec2f,
  @location(3) @interpolate(perspective,centroid) pigmentSky:vec4f,
  @location(4) @interpolate(flat) mat:u32,
  @location(5) @interpolate(flat) lod:vec3f,
  @location(6) @interpolate(perspective,centroid) local:vec3f,
}
fn bentPosition(i:PlantInput)->vec3f {
  let world=mat3x3f(i.a.xyz,i.b.xyz,i.c.xyz)*i.p+i.d.xyz;
  let height=max(0.0,i.p.y*length(i.b.xyz));
  let phase=dot(world.xz,vec2f(.36,.194));
  let sway=frame.wind.z*cos(phase+frame.wind.x);
  let ripple=frame.wind.w*cos(phase*2.7+world.y*1.35+frame.wind.y);
  // A continuous bend keeps the petiole, lamina and bearing shoot together.
  return world+vec3f(.83,-.06,.47)*min(height*height,3.8)*(.0067*sway+.0021*ripple);
}
@vertex fn bushSun(i:PlantInput)->@builtin(position) vec4f {
  return frame.viewProjection*vec4f(bentPosition(i),1);
}
@vertex fn bushVertex(i:PlantInput)->PlantVertex {
  var o:PlantVertex;
  o.p=bentPosition(i);
  o.local=i.p;
  o.clip=frame.viewProjection*vec4f(o.p,1);
  let normalMatrix=mat3x3f(cross(i.b.xyz,i.c.xyz),cross(i.c.xyz,i.a.xyz),cross(i.a.xyz,i.b.xyz));
  o.n=normalize(normalMatrix*i.nSky.xyz);
  o.uv=i.uv;
  o.pigmentSky=vec4f(i.tint.rgb*i.tint.rgb*1.6*vec3f(i.a.w,i.b.w,i.c.w),i.nSky.w*.5+.5);
  o.mat=i.mat;
  o.lod=i.props.yzw;
  return o;
}

fn hashCell(p:vec2f)->vec2f {
  var h=fract(vec3f(p.xyx)*vec3f(.1031,.1030,.0973));
  h+=dot(h,h.yzx+33.33);
  return fract((h.xx+h.yz)*h.zy);
}
fn reliefNormal(n:vec3f,dx:vec3f,dy:vec3f,h:f32,maxSlope:f32)->vec3f {
  let rx=cross(dy,n); let ry=cross(n,dx);
  let det=dot(dx,rx);
  let gradient=(rx*dpdx(h)+ry*dpdy(h))*sign(det)/max(1e-18,abs(det));
  return normalize(n-gradient*min(1.0,maxSlope*inverseSqrt(max(1e-20,dot(gradient,gradient)))));
}
fn bladeSurface(i:PlantVertex,front:bool,n0:vec3f,dx:vec3f,dy:vec3f,ux:vec2f,uy:vec2f)->Surface {
  let underside=i.mat>=5u || !front;
  let willow=i.mat==2u || i.mat==5u;
  let uv=i.uv; let t=uv.y; let axis=uv.x*2.0-1.0;
  let shoot=.5+.5*sin(dot(i.local,vec3f(9.2,17.4,8.5))+1.8*sin(i.local.z*7.7-i.local.x*5.8));
  let seed=shoot*6.283;
  // The unwrapped photo follows both margins and the midrib. The mesh's
  // first tenth is a petiole. Small continuous distortions within each half
  // keep differently grown leaves from carrying exactly the same markings.
  let lamina=clamp((t-.103)/.897,0.0,1.0);
  let tissueUV=vec2f(uv.x+.026*axis*(1.0-axis*axis)*sin(9.0*lamina+seed),
    lamina+.021*lamina*(1.0-lamina)*sin(7.0*lamina+seed+axis));
  let layer=select(1,0,willow);
  let tx=dpdx(tissueUV); let ty=dpdy(tissueUV);
  let tissue=textureSampleGrad(tissueAtlas,leafSampler,tissueUV,layer,tx,ty);
  let height=textureSampleGrad(tissueAtlas,leafSampler,tissueUV,layer,tx*1.9,ty*1.9).a;
  let blade=smoothstep(.094,.128,t);
  let relief=(height-.5)*select(.000105,.00015,willow)*blade*select(-1.0,.76,underside);
  let n=reliefNormal(n0,dx,dy,relief,select(.148,.105,underside));
  let tissueColor=exp2((tissue.rgb-.5)*select(2.6,2.25,willow));
  let juvenile=clamp(smoothstep(.041,.125,i.pigmentSky.r)*.61+.28*shoot,0.0,1.0);
  var pigment=i.pigmentSky.rgb; var rough=.61; var transmission=.77;
  if(willow) {
    pigment*=mix(vec3f(.70,.65,.56),vec3f(.91,.83,.68),juvenile);
    if(underside) {pigment=pigment*vec3f(1.16,1.02,1.25)+vec3f(.020,.025,.014);}
    rough=select(.70+.12*tissue.a,.82+.12*tissue.a,underside);
    transmission=.52+.19*juvenile;
  } else {
    pigment*=select(vec3f(1.0),vec3f(1.09,1.06,1.11),underside);
    rough=select(.53+.12*tissue.a,.70+.13*tissue.a,underside);
  }
  pigment*=mix(vec3f(1),tissueColor,blade*select(1.0,.83,underside));
  // The bearing midrib and registered subsidiary veins have thicker tissue
  // and a lower transmitted fraction than the thin mesophyll panels.
  let mid=(1.0-smoothstep(.009,.032+min(.06,max(length(ux),length(uy))),abs(axis)))*(1.0-.54*t);
  let rib=clamp(2.4*(tissue.a-.52),0.0,1.0);
  return Surface(pigment,n,rough,i.pigmentSky.a,transmission*(1.0-blade*(.31*mid+.32*rib)),1,1);
}
fn twigSurface(i:PlantVertex,n:vec3f,dx:vec3f,dy:vec3f,ux:vec2f,uy:vec2f)->Surface {
  let a=i.uv.x*6.283;
  let green=i.mat==1u;
  let age=smoothstep(.14,1.08,i.local.y);
  let cambium=.5+.5*sin(dot(i.local,vec3f(17.0,11.0,25.0))+1.5*sin(a+i.uv.y*5.0));
  let streak=.5+.5*sin(a*7.0+1.9*sin(i.uv.y*11.0)+sin(a*3.0));
  let detail=1.0-smoothstep(.016,.09,max(length(ux),length(uy)));
  let young=clamp(age*.65+.42*cambium,0.0,1.0);
  var pigment=i.pigmentSky.rgb;
  if(!green){
    let old=pigment*vec3f(.90,.99,1.10)+vec3f(.008,.011,.007);
    let shoot=pigment*mix(vec3f(1.21,.85,.76),vec3f(1.14,1.31,.86),cambium);
    pigment=mix(old,shoot,young);
  }
  pigment*=1.0+detail*((streak-.5)*.24+(cambium-.5)*.16);
  // Scattered pale cork pores are transverse to the fibre. Random cell
  // offsets break up rows; derivatives filter them away on distal twigs.
  let chart=vec2f(i.uv.x*8.0,i.uv.y*34.0);
  let cell=floor(chart);
  let noise=hashCell(vec2f(cell.x%8.0,cell.y));
  let q=(fract(chart)-(.27+.46*noise))/vec2f(.15+.18*noise.x,.067+.038*noise.y);
  let pore=1.0-smoothstep(.24,1.0,dot(q,q));
  let fade=1.0-smoothstep(.20,.85,max(length(ux*vec2f(8,34)),length(uy*vec2f(8,34))));
  let lenticel=pore*fade*smoothstep(.22,.58,noise.y)*select(1.0,.30,green);
  pigment=mix(pigment,pigment*vec3f(1.56,1.47,1.34)+vec3f(.022,.018,.012),lenticel);
  let nn=reliefNormal(n,dx,dy,.000070*lenticel+.000035*streak*detail,.13);
  return Surface(pigment,nn,select(.83-.17*young,.61,green),i.pigmentSky.a,0,1,1);
}
// Diffuse transport through the blade is strongest between veins. Evaluate
// direct transmission on the sunward face of the sheet so an underside does
// not read its own depth as an occluder. Overhead sky also reaches the shaded
// side through mesophyll; the same stand volume attenuates that irradiance.
fn broadleafShade(s:Surface,p:vec3f,geo:vec3f)->vec3f {
  var reflective=s;
  reflective.leaf=0.0;
  let reflected=shade(reflective,p,geo,false,true);
  let tissue=(vec3f(.020,.028,.002)+s.albedo*vec3f(.90,1.10,.33))*s.leaf;
  let hemi=irradianceOverPi(probeDirection(-s.normal))*tissue*.29*s.ao*standSky(p);
  let back=max(-dot(s.normal,frame.sun.xyz),0.0);
  if(back<=0.0){return reflected+hemi;}
  let v=normalize(frame.eyeTime.xyz-p);
  let forward=max(0.0,-dot(v,frame.sun.xyz));
  let direct=vec3f(2.42,2.18,1.78)*tissue*back*(.74+.26*forward*forward);
  return reflected+hemi+direct*visibility(p,-geo);
}
fn bushCoverage(i:PlantVertex)->u32 {
  if(i.lod.y==0.0){return 15u;}
  let mask=foliageMask4(i.lod.x,vec2u(i.clip.xy),coverageLayer(u32(i.lod.z)));
  return select(15u^mask,mask,i.lod.y>0.0);
}
struct BushColor { @location(0) color:vec4f, @builtin(sample_mask) mask:u32 }
@fragment fn fsBush(i:PlantVertex,@builtin(front_facing) front:bool)->BushColor {
  let dx=dpdx(i.p); let dy=dpdy(i.p); let ux=dpdx(i.uv); let uy=dpdy(i.uv);
  // The cut edge joins two opposing tissue normals. At their midpoint the
  // interpolant vanishes; use the actual edge face for those fragments.
  let face=-cross(dx,dy);
  let facing=select(-face,face,dot(face,frame.eyeTime.xyz-i.p)>=0.0);
  let raw=select(facing,i.n*select(-1.0,1.0,front),dot(i.n,i.n)>.008);
  let n=raw*inverseSqrt(max(1e-30,dot(raw,raw)));
  var s=Surface(i.pigmentSky.rgb,n,.74,i.pigmentSky.a,0,1,1);
  if(i.mat==4u) {
    // Waxy bloom broadens the highlight on a ripe bilberry.
    s.rough=.52;
  } else if(i.mat==0u || i.mat==1u) {
    s=twigSurface(i,n,dx,dy,ux,uy);
  } else {
    s=bladeSurface(i,front,n,dx,dy,ux,uy);
  }
  var color:vec3f;
  if(s.leaf>0.0){color=broadleafShade(s,i.p,n);}
  else{color=shade(s,i.p,n,false,true);}
  return BushColor(vec4f(atmosphere(color,i.p),1),bushCoverage(i));
}
@fragment fn fsBushIds(i:PlantVertex)->@location(0) vec4f {
  if(countOneBits(bushCoverage(i))<2u){discard;}
  let d=u32(clamp(round(distance(i.p,frame.eyeTime.xyz)*1000.0),0.0,65535.0));
  return vec4f(vec3f(7.0,f32(d>>8u),f32(d&255u))/255.0,1);
}
`;
