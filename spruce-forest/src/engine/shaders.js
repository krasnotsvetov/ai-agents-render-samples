import { litterContactWGSL } from '../litterContact.js';
import { rootContactWGSL } from './rootContactField.js';
import { standLightWGSL } from './standLight.js';
import {SCAN_U} from '../props/propMesh.js';
import {rootPlateWGSL} from '../props/rootPlateMaterial.js';
import {fractureWGSL} from '../treeFracture.js';
import { environmentWGSL } from './environment.js';
import { foliageTissueWGSL } from '../foliage-surface.js';
import { captureTransferWGSL } from './impostorTransfer.js';
import { FOLIAGE_COVERAGE_WGSL } from '../foliage-coverage.js';
import { SURFACE_WGSL } from '../surfaces.js';
import { decodeTreeCollarWGSL, treeBarkWGSL } from '../treeMaterial.js';
import { fullScreenVertex,screenTriangle } from './gpu.js';
import { grassCoverShader } from '../grass/field.js';
import { landformWGSL } from '../landformMaterial.js';
import { imprintWGSL } from '../roadImpressions.js';
import { mireMaterialWGSL } from '../mire/material.js';
import { mirePlantWGSL } from '../mire/plantMaterial.js';
import { SOIL } from '../soilFlags.js';
import { LAKE_WGSL } from '../lake.js';
import { GRASS_BLEND, GRASS_FAR } from '../grass/constants.js';
import { propVertexWGSL, propsWGSL, PROP_FLAG, PROP_ROCK_U } from '../props/propsMaterial.js';

export const globals = /* wgsl */ `
struct Frame {
  viewProjection: mat4x4f,
  shadowNear: mat4x4f,
  shadowFar: mat4x4f,
  eyeTime: vec4f,
  sun: vec4f,
  right: vec4f,
  up: vec4f,
  forward: vec4f,
  screen: vec4f,
  wind: vec4f,
}
@group(0) @binding(0) var<uniform> frame: Frame;
`;

export const commonVertex = FOLIAGE_COVERAGE_WGSL + /* wgsl */ `
struct Input {
  @location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
  @location(3) color: vec3f, @location(4) mat: f32,
  @location(5) a: vec4f, @location(6) b: vec4f, @location(7) c: vec4f, @location(8) d: vec4f,
  @location(11) contactBits:u32, @location(9) diffuseVisibility:vec4f, @location(10) properties:vec4f,
}
struct Varying {
  @builtin(position) @invariant clip: vec4f, @location(0) @interpolate(perspective,centroid) world: vec3f, @location(1) @interpolate(perspective,centroid) normal: vec3f,
  @location(2) @interpolate(perspective,centroid) uv: vec2f, @location(3) @interpolate(perspective,centroid) rgb: vec3f, @location(4) @interpolate(flat) mat: u32,
  @location(5) @interpolate(perspective,centroid) otherChart: vec3f, @location(6) @interpolate(perspective,centroid) otherTint: vec3f,
  @location(7) @interpolate(flat) layerSeed:u32, @location(8) @interpolate(perspective,centroid) skyLight:f32,
  @location(9) @interpolate(flat) lod:vec3f,
  @location(10) @interpolate(perspective,centroid) woodLocal:vec4f,
  // Ground props: height above the fitted ground, decay/variant code, random, flag.
  @location(11) @interpolate(perspective,centroid) prop:vec4f,
}
${decodeTreeCollarWGSL}
fn windOffset(world:vec3f)->vec3f {
  // A continuous world-space deformation moves each needle and its parent together.
  // sin(x+t)-sin(x) = 2 sin(t/2) cos(x+t/2).
  // The frame uniform carries the two oscillators’ phase and amplitude.
  let phase = dot(world.xz,vec2f(0.13,0.07));
  let wave = frame.wind.z*cos(phase+frame.wind.x);
  let ripple = frame.wind.w*cos(world.y*0.71+phase*2.7+frame.wind.y);
  return vec3f(0.69,0.0,0.39) * (wave*0.06+ripple*0.011) * smoothstep(0.3,17.0,world.y);
}
fn transformedNormal(a:vec3f,b:vec3f,c:vec3f,n:vec3f)->vec3f {
  // Cofactors are the inverse transpose up to scale, including nonuniform spray transforms.
  let detSign = sign(dot(a,cross(b,c)));
  let normals = mat3x3f(cross(b,c),cross(c,a),cross(a,b)) * detSign;
  return normalize(normals*n);
}
fn solidWorld(i:Input,material:u32)->vec3f {
  let m = mat3x3f(i.a.xyz,i.b.xyz,i.c.xyz);
  var world = m*i.p+i.d.xyz;
  if(i.properties.x>=0.0 && material!=3u && material!=10u && material!=11u) {world+=windOffset(world);}
  return world;
}
@vertex fn solidSunVertex(i:Input)->@builtin(position) vec4f {
  return frame.viewProjection*vec4f(solidWorld(i,u32(round(i.mat))%16u),1.0);
}
${propVertexWGSL}
fn transformVertex(i:Input)->Varying {
  var o: Varying;
  let material=u32(round(i.mat))%16u;
  let world=solidWorld(i,material);
  o.clip = frame.viewProjection*vec4f(world,1.0); o.world = world;
  o.normal = transformedNormal(i.a.xyz,i.b.xyz,i.c.xyz,i.n);
  o.prop=propVarying(i,world);
  if(i.mat==19.0){o.prop.w=-1.0;}
  let tint=select(vec3f(i.a.w,i.b.w,i.c.w),vec3f(1.0),o.prop.w>0.5);
  let offsetByte=i.diffuseVisibility.y*255.0;
  let barkOffset=select(0.0,(offsetByte-128.0)/8000.0,i.diffuseVisibility.y>0.0 && (i.properties.x>=0.0 || i.properties.w>=${PROP_FLAG}.0));
  o.woodLocal=vec4f(i.p,barkOffset);
  o.uv=i.uv; o.rgb=i.color*tint; o.mat=material;
  o.skyLight=i.diffuseVisibility.x*i.properties.x; o.lod=i.properties.yzw;
  o.layerSeed=(u32(round(i.mat))>>4u)^foliageHash(bitcast<u32>(i.d.x)^bitcast<u32>(i.d.y)^bitcast<u32>(i.d.z));
  if(material==0u || material==3u) {
    let bits=i.contactBits;
    let alpha=f32((bits>>20u)&15u)/15.0;
    o.otherChart=vec3f(vec2f(f32(bits & 1023u),f32((bits>>10u)&1023u))*(alpha/1023.0),alpha);
  }
  if(material==3u) {
    o.otherTint=vec3f(clamp((i.mat-3.0)*4.0,0.0,1.0),i.diffuseVisibility.zw);
    // Mire byte: live moss (high nibble) and cushion crest (low nibble).
    o.woodLocal=vec4f(i.diffuseVisibility.y,f32((i.contactBits>>28u)&15u)/15.0,f32((i.contactBits>>24u)&15u)/15.0,0.0);
    let layer=i.contactBits>>29u;
    if(layer>0u && i.diffuseVisibility.y==0.0) {
      // Interpolate material weights across the boundary between two parcels.
      let stone=select(select(.22,.62,layer==2u || layer==5u),.94,layer==1u);
      let humus=select(select(.08,.47,layer==6u),.89,layer==4u || layer==7u);
      let failed=select(0.0,1.0,layer>=5u);
      o.prop=vec4f(stone,humus,failed,o.prop.w);
      o.woodLocal=vec4f(0.0,1.0,f32((i.contactBits>>24u)&31u)/31.0,1.0);
    }
  }
  if(o.mat>=6u && o.mat<=9u) { decodeTreeCollar(i,&o,tint); }
  return o;
}
@vertex fn vertex(i:Input)->Varying {return transformVertex(i);}
struct ShootInput {
  @location(0) p:vec3f,@location(1) nSky:vec4f,@location(2) uv:vec2f,
  @location(3) tint:vec4f,@location(4) id:u32,
  @location(5) a:vec4f,@location(6) b:vec4f,@location(7) c:vec4f,@location(8) d:vec4f,
  @location(10) props:vec4f,
}
@vertex fn shootVertex(s:ShootInput)->Varying {
  var i:Input;
  i.p=s.p;i.n=s.nSky.xyz;i.uv=s.uv;i.color=s.tint.rgb*s.tint.rgb*1.6;i.mat=f32(s.id);
  i.a=s.a;i.b=s.b;i.c=s.c;i.d=s.d;i.diffuseVisibility=vec4f(s.nSky.w*.5+.5,0,0,0);i.properties=s.props;
  return transformVertex(i);
}`;

const textures = imprintWGSL + /* wgsl */ `
@group(1) @binding(0) var tileSampler: sampler;
@group(1) @binding(1) var albedos: texture_2d_array<f32>;
@group(1) @binding(2) var normals: texture_2d_array<f32>;
@group(1) @binding(3) var properties: texture_2d_array<f32>;
@group(1) @binding(4) var foliageColor: texture_2d<f32>;
@group(1) @binding(5) var foliageNormal: texture_2d<f32>;
@group(1) @binding(6) var leafSampler: sampler;
@group(1) @binding(15) var exposedWood:texture_2d<f32>;
@group(1) @binding(16) var contactColor: texture_2d_array<f32>;
@group(1) @binding(17) var contactDetails: texture_2d_array<f32>;
@group(1) @binding(21) var microBark: texture_2d<f32>;
@group(1) @binding(24) var<storage,read> lakes: array<f32>;
`+LAKE_WGSL+/* wgsl */ `
// Lake shore (src/lake.js): x = water depth over this point (m), y = wetness
// of the bank just above the waterline, z = height above the water, w = 1 near a lake.
fn lakeShore(p:vec3f)->vec4f {
  if(lakes[0]<.5) {return vec4f(0.0);}
  let hit=lakeAt(p.xz);
  if(hit.s<-9.5) {return vec4f(0.0);}
  let h=p.y-hit.level;
  let n=lakeNoise(p.xz*2.3)*.6+lakeNoise(p.xz*7.1)*.4;
  let wet=1.0-smoothstep(.012,.06+.11*n,h);
  return vec4f(max(0.0,-h),wet,h,1.0+f32(lakeOptics(hit.index)));
}
// Sunlight focused by the ripples on a shallow bed: the network of a
// cellular (F2-F1) pattern whose feature points wander with time, on a
// domain warped by low-frequency noise so no lattice reads, in drifting
// patches (the ripple field is patchy too).
fn lakeCaustics(p:vec2f,t:f32)->f32 {
  let warp=vec2f(lakeNoise(p*.45+vec2f(3.1,t*.05)),lakeNoise(p*.45+vec2f(11.7,-t*.04)))-.5;
  let w=p+warp*1.6;
  var total=0.0;
  for(var layer=0;layer<2;layer++) {
    let q=w*select(2.3,3.9,layer==1)+vec2f(f32(layer)*7.1,0.0);
    let cell=floor(q); let f=fract(q);
    var d1=8.0; var d2=8.0;
    for(var j=-1;j<=1;j++) { for(var k=-1;k<=1;k++) {
      let o=vec2f(f32(k),f32(j));
      let h=vec2f(lakeHash(cell+o),lakeHash(cell+o+vec2f(31.7,11.3)));
      let pt=o+.5+.42*sin(t*(.9+.6*h)+6.2831*h)-f;
      let d=dot(pt,pt);
      if(d<d1){d2=d1;d1=d;} else if(d<d2){d2=d;}
    }}
    let ridge=1.0-smoothstep(.0,.5,sqrt(d2)-sqrt(d1));
    total+=ridge*ridge*select(.6,.4,layer==1);
  }
  // Normalised to a unit mean (0.406 measured over space and time) so the
  // focusing only redistributes the transmitted sun.
  return total/.406;
}
`;

export const lighting = environmentWGSL + standLightWGSL + /* wgsl */ `
@group(2) @binding(0) var shadowTexture:texture_depth_2d_array;
@group(2) @binding(1) var shadowSampler:sampler_comparison;

fn sampleShadow(pos:vec4f, layer:i32, bias:f32)->f32 {
  let uv=pos.xy*vec2f(.5,-.5)+.5;
  let step=1.0/vec2f(textureDimensions(shadowTexture));
  let z=pos.z-bias;
  return 0.25*(
    textureSampleCompareLevel(shadowTexture,shadowSampler,uv+vec2f(-0.74,-0.36)*step,layer,z)+
    textureSampleCompareLevel(shadowTexture,shadowSampler,uv+vec2f( 0.37,-0.76)*step,layer,z)+
    textureSampleCompareLevel(shadowTexture,shadowSampler,uv+vec2f( 0.76, 0.38)*step,layer,z)+
    textureSampleCompareLevel(shadowTexture,shadowSampler,uv+vec2f(-0.31, 0.78)*step,layer,z));
}
fn visibility(p:vec3f,n:vec3f)->f32 {
  let lit=clamp(dot(n,frame.sun.xyz),0.0,1.0);
  let nearPos=frame.shadowNear*vec4f(p+n*(.005*(1.0-lit)),1);
  let edge=max(abs(nearPos.x),abs(nearPos.y));
  if(edge<0.92 && nearPos.z>0 && nearPos.z<1) {
    // Estimate sun penumbra from local blocker depth. A bark ridge retains
    // contact detail while upper boughs cast softer shadows on the duff.
    let uv=nearPos.xy*vec2f(.5,-.5)+.5; let dims=vec2f(textureDimensions(shadowTexture));
    let pixel=vec2i(uv*dims);
    let z=nearPos.z-(.00006+.00010*(1.0-lit));
    let taps=array<vec2i,4>(vec2i(-2,-1),vec2i(1,-2),vec2i(2,1),vec2i(-1,2));
    var total=0.0; var count=0.0;
    for(var k=0u;k<4u;k++){
      let gap=z-textureLoad(shadowTexture,pixel+taps[k],0,0);
      if(gap>0.0) {total+=gap; count+=1.0;}
    }
    let footprint=clamp(.65+total/max(1.0,count)*220.0*.00465*dims.x/26.0,.65,6.0)/dims;
    let disk=array<vec2f,8>(vec2f(.17,.18),vec2f(-.37,.19),vec2f(.13,-.51),vec2f(.45,.44),
      vec2f(-.67,-.30),vec2f(.73,-.37),vec2f(-.33,.81),vec2f(-.14,-.94));
    var light=0.0;
    for(var k=0u;k<8u;k++){light+=textureSampleCompareLevel(shadowTexture,shadowSampler,uv+footprint*disk[k],0,z);}
    return light*.125;
  }
  let farPos=frame.shadowFar*vec4f(p+n*.013,1);
  var farValue=standSun(p);
  if(max(abs(farPos.x),abs(farPos.y))<0.995 && farPos.z>0 && farPos.z<1) {
    let border=max(abs(farPos.x),abs(farPos.y));
    farValue=mix(sampleShadow(farPos,1,0.00015+0.00020*(1.0-lit)),farValue,smoothstep(.72,.995,border));
  }
  if(edge<1 && nearPos.z>0 && nearPos.z<1) {
    return mix(sampleShadow(nearPos,0,0.00010),farValue,smoothstep(.92,1.0,edge));
  }
  return farValue;
}
struct Surface {albedo:vec3f, normal:vec3f, rough:f32, ao:f32, leaf:f32, alpha:f32, reliefSun:f32}
// Curved needle facets retain a broad sky reflection when their normal map
// filters down to one direction. Integrate the unresolved grazing lobe
// against the same irradiance probe as the resolved material.
fn shootSkyReflection(view:vec3f,rough:f32,ao:f32) -> vec3f {
  let rim=1.0-smoothstep(-.30,.50,view.y);
  return irradianceOverPi(vec3f(0,1,0))*ao*(.008+.006*rim)*clamp(rough/.53,.72,1.25);
}
// Opposite-side light through live needle tissue. The integrated spectral
// response follows the sample reflectance and transmittance of Picea abies.
// A broad forward lobe is strongest when the eye faces the light source.
fn needleTransmission(s:Surface,l:vec3f,v:vec3f)->vec3f {
  let forward=max(dot(-v,l),0.0);
  let angular=.64+.36*forward*forward*forward;
  let greenTissue=s.leaf*smoothstep(-.006,.013,s.albedo.g-s.albedo.r);
  return greenTissue*vec3f(.052,.103,.004)*angular*max(0.0,-dot(s.normal,l));
}
fn shade(s:Surface, p:vec3f, geo:vec3f,projectedShoot:bool,staticReceiver:bool)->vec3f {
  let n=s.normal;
  let l=frame.sun.xyz; let v=normalize(frame.eyeTime.xyz-p);
  let h=normalize(l+v);
  let nl=max(dot(n,l),0.0); let nv=max(dot(n,v),0.015);
  let vh=max(dot(v,h),0.0); let nh=max(dot(n,h),0.0);
  var indirect=reflectedEnvironment(s.albedo,n,v,s.rough,s.ao);
  if(projectedShoot){indirect+=shootSkyReflection(v,s.rough,s.ao);}
  // Ground objects receive the crown's hemispherical sky shadow in both
  // scenes. Single-tree wood and shoots already carry their own canopy bake.
  if(frame.sun.w!=0.0) {
    indirect*=standSky(p);
  } else if(staticReceiver) {
    // At an open-grown tree, include diffuse bounce from the surrounding
    // clearing. Match the residual ambient response on the woody receiver.
    indirect*=mix(sampleStandVisibility(p).x,1.0,.36);
  }
  if(nl==0.0 && s.leaf==0.0){return indirect;}
  let a2=pow(max(.24,s.rough),4.0);
  let den=nh*nh*(a2-1.0)+1.0;
  let distribution=a2/(3.14159*den*den);
  let smith=.5/max(.001,nl*sqrt(nv*nv*(1.0-a2)+a2)+nv*sqrt(nl*nl*(1.0-a2)+a2));
  let F=.035+(1.0-.035)*pow(1.0-vh,5.0);
  let spec=min(0.8,distribution*smith*F*nl);
  let vis=visibility(p,geo);
  let sunColor=vec3f(2.42,2.18,1.78);
  let direct=sunColor*(s.albedo*nl+needleTransmission(s,l,v)+vec3f(spec))*vis*s.reliefSun;
  return indirect+direct;
}
fn atmosphere(color:vec3f, p:vec3f)->vec3f {
  return aerialPerspective(color,p-frame.eyeTime.xyz);
}`;

export const sceneShaderFor = farCanopy => /* wgsl */ `
diagnostic(off, derivative_uniformity);
`+globals+commonVertex+textures+grassCoverShader(farCanopy)+landformWGSL+SURFACE_WGSL+lighting+treeBarkWGSL+/* wgsl */ `
${foliageTissueWGSL}
${fractureWGSL}
${rootPlateWGSL}
${propsWGSL}
fn contactSurface(i:Varying,base:Surface,tone:f32,ao:f32)->Surface {
  let coverage=clamp(i.otherChart.z,0.0,1.0);
  if(coverage<0.002) {return base;}
  let uv=i.otherChart.xy/coverage;
  let ux=dpdx(uv); let uy=dpdy(uv);
  let frameTS=surfaceFrame(normalize(i.normal),dpdx(i.world),dpdy(i.world),ux,uy);
  var props=textureSampleGrad(contactDetails,leafSampler,uv,0,ux,uy);
  var at=uv;
  let view=frame.eyeTime.xyz-i.world;
  let v=transpose(frameTS)*normalize(view);
  if(dot(view,view)<25.0) {
    // Centimetre-scale relief from the donor's measured height residual.
    let metres=(props.a*255.0-128.0)*(.012/127.0);
    at+=v.xy/max(.32,v.z)*metres*.58*(1.0-smoothstep(3.0,5.0,length(view)));
    props=textureSampleGrad(contactDetails,leafSampler,at,0,ux,uy);
  }
  let color=textureSampleGrad(contactColor,leafSampler,at,0,ux,uy);
  let xy=props.rg*2.0-1.0;
  let normal=normalize(frameTS*vec3f(xy,sqrt(max(.02,1.0-dot(xy,xy)))));
  // Preserve the host bark's fine scale beneath the photographed patina.
  // Moss and fines accumulate in upward-facing recesses; on steep flanks
  // only scattered patches of damp bark catch the donor material.
  let luminance=vec3f(.2126,.7152,.0722);
  let moss=smoothstep(.00,.18,(color.g-.70*color.r-.12*color.b)/max(.02,color.r+color.g+color.b));
  let exposed=clamp(normalize(i.normal).y,0.0,1.0);
  let wood=i.mat==0u; let turf=i.mat==10u;
  let adheres=select(.46+.22*moss,.17+.39*exposed+.14*moss,wood);
  let weight=coverage*select(adheres,1.0,turf);
  let grain=clamp(dot(base.albedo,luminance)/select(.065,.092,wood),.48,1.55);
  var pigment=color.rgb*vec3f(.53,.61,.58)*tone*mix(1.0,grain,.42);
  if(turf) {
    let edge=clamp(i.rgb.b,0.0,1.0);
    pigment=mix(vec3f(.048,.033,.020),color.rgb*vec3f(.66,.65,.63)*tone,.32+.68*edge);
  }
  return Surface(mix(base.albedo,pigment,weight),normalize(mix(base.normal,normal,weight)),
    mix(base.rough,color.a,weight),mix(base.ao,ao*mix(.36,1.0,props.b),weight),0,1,base.reliefSun);
}
fn physicalShoot(world:vec3f,normal:vec3f,uv:vec2f,rgb:vec3f,mat:u32)->Surface {
  let n=normalize(normal);
  var s=Surface(rgb,n,.72,1.0,0.0,1.0,1.0);
  if(mat==2u) {
    let tissue=needleTissue(rgb,uv,fwidth(uv));
    let facet=cross(dpdx(world),dpdy(world));
    let geometric=facet*select(-1.0,1.0,dot(facet,n)>=0.0)/max(1e-14,length(facet));
    s.normal=normalize(n+.54*geometric); s.albedo=tissue.rgb; s.rough=tissue.a; s.leaf=1.0;
    return s;
  }
  let tissue=youngWoodTissue(rgb,uv,fwidth(uv),mat==14u);
  let ux=dpdx(uv);let uy=dpdy(uv);
  if(mat==13u && abs(ux.x*uy.y-ux.y*uy.x)>1e-15) {
    let b=surfaceFrame(n,dpdx(world),dpdy(world),ux,uy);
    s.normal=normalize(b*vec3f(twigRelief(uv,fwidth(uv)),1.0));
  }
  s.albedo=tissue.rgb; s.rough=tissue.a; return s;
}
override crownProjection:bool = false;
fn projectedShoot(uv:vec2f,dx:vec2f,dy:vec2f,basis:mat3x3f,front:bool,rgb:vec3f,a:vec4f)->Surface {
  let detail=textureSampleGrad(foliageNormal,leafSampler,uv,dx,dy);
  let t=detail.xyz*2.0-1.0;
  // At stand scale the filtered direction feeds the BRDF and reflection
  // vector. The mean normal's length still carries variance for roughness.
  let mean=basis*vec3f(t.xy,t.z*select(-1.0,1.0,front));
  let normal=select(mean,normalize(mean),crownProjection);
  let rough=sqrt(clamp(detail.a*detail.a+.36*(1.0-dot(t,t)),.09,.82));
  return Surface(a.rgb*rgb,normal,rough,1,1,a.a,1);
}
// Substrate mosaic over the two organic scans (src/substrate.js). Each
// substrate is a pigment applied with the scan's own luminance detail, so
// the same grading holds for resolved charts and their distant means. Its
// boundary is height-blended: lichen and moss hold the cushion tops, humus
// and scraped mineral the lows, and a decimetre noise frays every edge.
fn soilMosaicWeight(w:f32,bias:f32,coarse:f32)->f32 {
  // Coarse texels already hold the expected share of the substrate.
  return mix(smoothstep(0.0,1.0,clamp((w-.5)*2.2+.5+bias,0.0,1.0)),w,coarse);
}
// forced >= 0: a floor-layer cushion (src/floor) that carries its own
// substrate (feather-moss share) instead of the field's share at its position.
fn soilMosaic(tile:GroundPbr,world:vec3f,litter:f32,mineral:f32,forced:f32)->GroundPbr {
  let coord=vec3f(world.x*2.9,0.0,world.z*2.9);
  let footprint=surfaceFootprint(coord);
  let fray=filteredValueNoise(coord,footprint);
  let tint=filteredValueNoise(coord*.21+vec3f(7.3,0.0,2.1),footprint*.21);
  if(${SOIL.mosaic ? 'false' : 'true'}) {return tile;}
  var w=min(substrateAt(world.xz)*${SOIL.strength.toFixed(3)},vec4f(1.0))*(1.0-smoothstep(.15,.6,mineral));
  if(forced>=0.0){w=vec4f(forced,0.0,0.0,0.0);}
  if(w.x+w.y+w.z+w.w<.003) {return tile;}
  let lum=vec3f(.2126,.7152,.0722);
  let mean=mix(.0566,.0629,clamp(litter,0.0,1.0));
  let r=clamp(dot(tile.color,lum)/mean,.25,3.0);
  let hd=tile.properties.b-.45;
  let coarse=select(substrateCoarse(world.xz),0.0,forced>=0.0);
  let edge=.42*(fray-.5);
  var graded=tile;
  // Short dry grass litter: straw with the scan's fibre detail.
  let thatch=soilMosaicWeight(w.w,edge+.25*hd,coarse);
  let straw=mix(vec3f(.098,.084,.050),vec3f(.084,.076,.046),tint)*pow(r,.8);
  graded.color=mix(graded.color,straw,thatch*.55);
  graded.properties.g=mix(graded.properties.g,.86,thatch);
  // Feather-moss carpet: muted olive-green, mixed into the sod rather than
  // painted over it (saturated carpets read as neon blotches).
  let moss=soilMosaicWeight(w.x,edge+.55*hd,coarse);
  let carpet=mix(vec3f(.044,.056,.026),vec3f(.055,.064,.030),tint)*pow(r,.9);
  graded.color=mix(graded.color,carpet,moss*.75);
  graded.properties.g=mix(graded.properties.g,.78,moss);
  // Lichen-heath: pale Cladonia cushions on the highs, dark dwarf shrub
  // and crowberry between them.
  let lichen=soilMosaicWeight(w.y,edge+1.1*hd,coarse);
  let pale=smoothstep(-.10,.12,hd+.30*(fray-.5));
  let heath=mix(vec3f(.038,.043,.024),mix(vec3f(.120,.118,.082),vec3f(.104,.106,.072),tint),.20+.60*pale)*pow(r,.55);
  graded.color=mix(graded.color,heath,lichen);
  graded.properties.g=mix(graded.properties.g,.92,lichen);
  // Bare humus in the lows; a few scrapes reach the paler eluvial mineral.
  let humus=soilMosaicWeight(w.z,edge-1.1*hd,coarse);
  let bleached=smoothstep(.72,.86,tint);
  let bare=mix(vec3f(.040,.031,.021),vec3f(.070,.060,.046),bleached)*pow(r,.6);
  graded.color=mix(graded.color,bare,humus*.9);
  graded.properties.g=mix(graded.properties.g,mix(.62,.84,bleached),humus);
  // Sunken scrapes see less sky than the cushions around them.
  graded.properties.r*=1.0-.16*humus;
  // Cushions read rounder than the flattened sod they replace; damp humus
  // and scraped mineral are smoother.
  let relief=(1.0+.18*moss+.30*lichen)*(1.0-.45*humus);
  graded.tangentNormal=vec3f(graded.tangentNormal.xy*relief,graded.tangentNormal.z);
  return graded;
}
${mireMaterialWGSL}
${mirePlantWGSL}
fn surface(i:Varying,front:bool)->Surface {
  let n=normalize(i.normal);
  var s=Surface(i.rgb,n,.72,1.0,0.0,1.0,1.0);
  if(i.mat==2u || i.mat==13u || i.mat==14u) {
    return physicalShoot(i.world,i.normal,i.uv,i.rgb,i.mat);
  }
  if(i.mat==15u) {
    if(i.prop.w>.5 && i.uv.x>=${SCAN_U}.0){
      var wood=deadwoodSurface(i,i.uv-vec2f(${SCAN_U}.0,0));
      if(i.rgb.z<.999) {
        let uv=i.rgb.xy;
        let dx=dpdx(uv);let dy=dpdy(uv);
        let bark=textureSampleGrad(albedos,tileSampler,uv,0,dx,dy).rgb;
        wood.albedo=mix(bark*.80,wood.albedo,i.rgb.z);
      }
      return wood;
    }
    if(i.prop.w>.5 && i.uv.x<0.0){return brownRotTissue(i.uv,i.rgb,i.world,n);}
    return fractureTissue(i.uv,i.rgb,i.world,n);
  }
  if(i.mat==10u && i.uv.x>=1024.0){return rootPlateSurface(i,n);}
  if(i.mat==4u) {
    if(mireLayer>=0 && i.uv.y < -3.8 && i.uv.y > -4.2){return mireHead(i,select(-n,n,front));}
    if(i.uv.y<=-5.9){return mireBlade(i,front,n,s);}
    // Folded sorrel blades encode measured leaf roughness below UV.y=-2.
    if(i.uv.y<=-2.0) {
      s.normal=select(-n,n,front);
      let diffuse=dot(i.rgb,vec3f(.2126,.7152,.0722));
      s.albedo=select(mix(i.rgb,vec3f(diffuse),.28)*.88,i.rgb,front);
      s.rough=select(.86,clamp(-i.uv.y-2.0,.38,.76),front);
    }
    return s;
  }
  if(i.mat==12u) {
    // Older, opaque resin crystallizes on the outer film. The thick fresh
    // bottom of the run remains darker, glossier and saturated with amber.
    let dry=clamp((i.rgb.b-.013)/.099,0.0,1.0);
    let crystal=surfaceFilteredNoise(i.woodLocal.xyz*890.0);
    s.albedo=i.rgb*(.94+.14*crystal*dry);
    s.rough=mix(.22,.62,dry*dry)*(.95+.10*crystal);
    return s;
  }
  if(i.mat==10u && i.uv.x>=${PROP_ROCK_U}.0) {return rockSurface(i);}
  if(i.mat==10u && i.uv.x>=2.0) {
    // All scanned floor props share the second array layer. Mesh UVs
    // register mineral, weathered wood and cone scales to their own relief.
    let uv=i.uv-vec2f(2,0);
    let dx=dpdx(uv); let dy=dpdy(uv);
    let color=textureSampleGrad(contactColor,leafSampler,uv,1,dx,dy);
    let props=textureSampleGrad(contactDetails,leafSampler,uv,1,dx,dy);
    let xy=props.rg*2.0-1.0;
    let basis=surfaceFrame(n,dpdx(i.world),dpdy(i.world),dx,dy);
    s.albedo=color.rgb*i.rgb;
    s.normal=normalize(basis*vec3f(xy,sqrt(max(.01,1.0-dot(xy,xy)))));
    s.rough=clamp(color.a,.26,1.0);
    s.ao=props.b;
    if(uv.x>.5) {
      // The scanned cone's open-sky fraction measures its scale overhangs.
      // A cosine-weighted circular aperture transmits the sun at high angles.
      let projected=max(0.0,dot(s.normal,frame.sun.xyz));
      let aperture=clamp(projected*inverseSqrt(max(.002,1.0-s.ao)),0.0,1.0);
      s.reliefSun=mix(1.0,aperture*aperture,1.0-s.ao*s.ao);
    }
    return s;
  }
  if(i.mat==10u && i.uv.x<0.0) {
    var turfInput=i;
    turfInput.otherChart=vec3f(-i.uv.x,i.uv.y,1.0);
    return contactSurface(turfInput,s,i.rgb.g,1.0);
  }
  if(i.mat==11u && i.uv.x>2.9) {
    // Fallen cone plates use the longitudinal wood scan with a fan-shaped
    // chart. A scale is two-sided and transmits little light through its base.
    let uv=i.uv-vec2f(4.0,0.0);
    let tissue=woodTissueMap(uv,dpdx(uv),dpdy(uv),false);
    let grain=clamp(dot(tissue.rgb,vec3f(.2126,.7152,.0722))/.215,.30,1.9);
    let side=n*select(-1.0,1.0,front);
    let rx=cross(dpdy(i.world),side); let ry=cross(side,dpdx(i.world));
    let det=dot(dpdx(i.world),rx);
    let h=.00042*tissue.a;
    let slope=(rx*dpdx(h)+ry*dpdy(h))/(select(-1.0,1.0,det>=0.0)*max(abs(det),1e-14));
    s.normal=normalize(side-slope*min(1.0,.62/max(.001,length(slope))));
    s.albedo=i.rgb*(.43+.65*grain)*select(.55,1.0,front);
    s.rough=.72+.20*tissue.a;s.ao=select(.65,.94,front);return s;
  }
  if(i.mat==10u || i.mat==11u) {
    let d=surfaceDebris(i.world,n,i.uv,i.rgb,i.mat);
    s.albedo=d.albedo; s.normal=d.normal; s.rough=d.rough; return s;
  }
  let deltaX=dpdx(i.uv); let deltaY=dpdy(i.uv);
  let basis=surfaceFrame(n,dpdx(i.world),dpdy(i.world),deltaX,deltaY);
  if(i.mat==5u) {
    let a=textureSampleGrad(foliageColor,leafSampler,i.uv,deltaX,deltaY);
    return projectedShoot(i.uv,deltaX,deltaY,basis,front,i.rgb,a);
  }
  if(i.mat==3u && i.prop.w < -0.5) {
    // Real water depth is interpolated from the clipped mud triangle.
    // The shallow margin transmits the same registered sediment chart.
    let view=normalize(frame.eyeTime.xyz-i.world);
    let bed=compactedSoil(surfaceGround(albedos,normals,properties,tileSampler,
      i.uv,deltaX,deltaY,0.0,i.rgb.b,vec2f(0),vec3f(0)),i.otherTint.y,i.otherTint.z);
    // Gravel tips breach shallow water at the very edge of the basin.
    let depth=i.rgb.r-max(0.0,bed.properties.b-.46)*.013;
    if(depth<=0.0){ discard; }
    let cover=smoothstep(.0006,.009,depth);
    let transmission=exp(-depth*23.0/max(.38,view.y));
    s.albedo=mix(vec3f(.021,.017,.011),bed.color*i.rgb.g,transmission);
    let bedN=normalize(basis*vec3f(bed.tangentNormal.xy,bed.tangentNormal.z));
    let ripple=vec2f(sin(dot(i.world.xz,vec2f(24,16))),sin(dot(i.world.xz,vec2f(-12,33))))*.008;
    s.normal=normalize(mix(bedN,vec3f(ripple.x,1.0,ripple.y),cover));
    s.rough=mix(bed.properties.g,.13,cover);
    s.ao=mix(bed.properties.r,.97,cover);
    return s;
  }
  if(i.mat==3u) {
    let view=frame.eyeTime.xyz-i.world;
    let ts=transpose(basis)*normalize(view);
    let parallax=.031*ts.xy/max(.38,ts.z)*(1.0-smoothstep(3.0,8.0,length(view)));
    let sunTS=transpose(basis)*frame.sun.xyz;
    let sunRay=vec3f(sunTS.xy/max(.25,sunTS.z),
                      smoothstep(.05,.35,sunTS.z)*(1.0-smoothstep(3.0,8.0,length(view))));
    // Tyre and boot impressions: parallax shifts the scan with the print.
    let footprint=max(length(dpdx(i.world)),length(dpdy(i.world)));
    let imp=roadImprint(i.world,frame.eyeTime.xyz,n,footprint,frame.sun.xyz,i.otherTint.x);
    let scan=surfaceGround(albedos,normals,properties,tileSampler,i.uv+imp.offset*.5,deltaX,deltaY,i.rgb.r,i.otherTint.x,parallax,sunRay);
    // Floor-layer cushions flag their own moss share in the instance seed (2..3).
    let floorMoss=select(-1.0,clamp(i.lod.z-2.0,0.0,1.0),i.lod.z>=2.0 && i.lod.z<3.5);
    var tile=soilMosaic(scan,i.world,i.rgb.r,i.otherTint.x,floorMoss);
    // Terrain landforms (src/landformMaterial.js): exposed soil profile on
    // steep faces, moss shoulders on rims, damp floors.
    let lf=landformAt(i.world.xz);
    var wall=LandformWall(0.0,vec3f(0),n,.8,1.0);
    if(lf.valid){wall=landformWall(i.world,n,lf,vec4f(i.prop.xyz,i.woodLocal.z),i.woodLocal.w);}
    if(i.otherTint.y>0.0){tile=compactedSoil(tile,i.otherTint.y,i.otherTint.z);}
    if(${SOIL.mosaic ? 'true' : 'false'}) {
      // Beyond the traced range (8 m, millimetre footprints) keep the scan's
      // measured mean self-shadowing (about 8% of direct sun at this sun
      // height) instead of switching it off, which brightened the far floor.
      let elev=smoothstep(.05,.35,sunTS.z);
      let traced=sunRay.z*(1.0-smoothstep(.002,.016,2.0*max(length(deltaX),length(deltaY))));
      tile.sunVisibility*=1.0-.076*max(0.0,elev-traced)*(1.0-smoothstep(.16,.84,i.otherTint.x));
    }
    var soil=tile.color;
    var tileNormal=tile.tangentNormal.xy*.96;
    var rough=clamp(tile.properties.g,mix(.55,.32,i.otherTint.y),1.0);
    let shore=lakeShore(i.world);
    var causticSun=1.0;
    if(shore.w>0.0) {
      // Saturated bank: darker and glossier just above the water, with a
      // faint drift line of needles at the last high water.
      let wet=shore.y;
      let drift=smoothstep(.06,.0,abs(shore.z-.13-.04*lakeNoise(i.world.xz*1.3)))*
        smoothstep(.45,.8,lakeNoise(i.world.xz*4.7))*(1.0-smoothstep(.0,.02,shore.x));
      soil=mix(soil,vec3f(.030,.021,.013),drift*.6);
      soil*=1.0-.48*wet;
      rough=mix(rough,.30,wet*.85);
      tileNormal*=1.0-.35*wet;
      // Under water: soft organic mud and sunken litter below the shelf,
      // washed sand and gravel (the vertex mineral layer) on gentle shores.
      let depth=shore.x;
      let under=smoothstep(.0,.05,depth);
      let organic=smoothstep(.12,.9,depth)*(1.0-.85*i.otherTint.x);
      let silt=lakeNoise(i.world.xz*.9)*.5+lakeNoise(i.world.xz*3.3)*.5;
      let mud=mix(vec3f(.026,.022,.015),vec3f(.040,.033,.021),silt);
      let grey=dot(soil,vec3f(.2126,.7152,.0722));
      let litter=mix(soil,vec3f(grey)*vec3f(1.05,.92,.70),.35)*.72;
      soil=mix(soil,mix(litter,mud,organic*(.55+.45*silt)),under);
      // Washed gravel near the waterline is wet and stained; submerged
      // stones carry an olive-brown biofilm (periphyton).
      let film=smoothstep(-.02,.06,depth)*i.otherTint.x;
      soil=mix(soil,soil*vec3f(.62,.56,.40)+vec3f(.008,.009,.003),film);
      tileNormal*=1.0-.55*under*organic;
      rough=mix(rough,.55,under);
      // Washed sand stays a wet, stained mid-tone rather than a pale ring.
      let sand=i.otherTint.x*smoothstep(-.25,.02,depth);
      soil=mix(soil,soil*vec3f(.70,.66,.58),sand);
      let shallow=smoothstep(.02,.12,depth)*(1.0-smoothstep(.25,1.1,depth))*
        (1.0-smoothstep(6.0,22.0,distance(frame.eyeTime.xyz,i.world)));
      // Caustics only where clear water lets the focused sun reach the bed:
      // none in humic or bog water; contrast falls with depth (defocus and
      // absorption) and comes in drifting patches. The term scales the
      // direct sun only, so shade and cloud remove it.
      if(shore.w>1.5 && shore.w<2.5) {
        let patches=smoothstep(.25,.75,lakeNoise(i.world.xz*.21+vec2f(frame.eyeTime.w*.03,0.0)));
        let gain=.55*patches*exp(-1.6*depth);
        causticSun=1.0+gain*shallow*(lakeCaustics(i.world.xz,frame.eyeTime.w)-1.0);
      }
    }
    if(imp.amount>0.0) {
      // Pressed fines are smoother, darker and wetter than loose aggregate.
      let pressed=imp.contact*imp.amount; let wet=imp.wet*pressed;
      let grey=dot(soil,vec3f(.2126,.7152,.0722));
      soil=mix(soil,mix(vec3f(grey),soil,.85)*.80,pressed)*(1.0-.38*wet);
      tileNormal*=1.0-.6*pressed;
      // Spoil pushed up around a print is looser and drier than the floor.
      soil*=1.0+clamp(imp.h*imp.amount*45.0,0.0,.16);
      rough=mix(rough,mix(.72,.42,wet),pressed);
      // A wet shore darkens around standing water; the pond is a mirror over
      // silt-coloured shallow water.
      let shore=imp.shore*imp.amount;
      soil*=1.0-.42*shore; rough=mix(rough,.38,shore); tileNormal*=1.0-.5*shore;
      let water=max(imp.water,imp.pond)*imp.amount;
      soil=mix(soil,soil*.28+vec3f(.006,.005,.0035),water);
      rough=mix(rough,.04,water);
      tileNormal*=1.0-water;
    }
    if(lf.valid) {
      let open=1.0-wall.exposure;
      var moss=vec3f(.044,.057,.026)*(.8+.4*lfNoise(i.world.xz*2.3));
      if(lf.cut>.5){moss*=clamp(dot(soil,vec3f(.2126,.7152,.0722))/.077,.3,2.0);}
      soil=mix(soil,moss,.42*lf.mask.z*open);
      soil*=1.0-.30*lf.mask.y*open;
      rough=mix(rough,.52,.45*lf.mask.y*open);
      soil=mix(soil,wall.color,wall.exposure);
      rough=mix(rough,wall.rough,wall.exposure);
      tileNormal*=open;
      // An eroded lake bank (src/shore/erodedBank.js): the face is saturated
      // and glossy for a hand's breadth above the water, with a ragged top.
      if(shore.w>0.0 && lf.erosion>.002) {
        let wetFace=(1.0-smoothstep(.02,.13+.11*lakeNoise(i.world.xz*vec2f(2.7,2.7)+vec2f(i.world.y*5.0,0.0)),shore.z))*lf.erosion*wall.exposure;
        soil*=1.0-.52*wetFace;
        rough=mix(rough,.26,.85*wetFace);
      }
    }
    let turf=grassTurf(soil*${SOIL.diag&2 ? '1.0' : 'i.rgb.g'},i.world,${GRASS_BLEND.toFixed(1)},${GRASS_FAR.toFixed(1)});
    s.albedo=turf.albedo;
    s.normal=normalize(basis*vec3f(tileNormal,tile.tangentNormal.z));
    if(imp.amount>0.0) {
      s.normal=normalize(s.normal-vec3f(imp.slope.x,0.0,imp.slope.y)*imp.amount*(1.0-imp.pond));
      s.normal=normalize(mix(s.normal,vec3f(0,1,0),imp.pond*imp.amount));
    }
    let openness=tile.properties.r;
    s.ao=openness*i.rgb.b*turf.ao*(1.0+clamp(imp.h*imp.amount*10.0,-.24,0.0));
    s.ao=mix(s.ao,.95,imp.pond*imp.amount);
    s.rough=rough;
    if(wall.exposure>0.0) {
      s.normal=normalize(mix(s.normal,wall.normal,wall.exposure));
      s.ao=mix(s.ao,wall.ao*i.rgb.b,wall.exposure);
    }
    // For a depression with an open zenith cone, cosine-weighted sky
    // visibility is sin(aperture)^2. Feather the inferred horizon because
    // organic layers have gaps and their rim is irregular in azimuth.
    let horizon=sqrt(max(0.0,1.0-openness));
    let sunHeight=dot(n,frame.sun.xyz);
    s.reliefSun=min(tile.sunVisibility,mix(.43,1.0,smoothstep(horizon-.31,horizon+.17,sunHeight)))*turf.sun*mix(1.0,imp.sun,imp.amount)*causticSun;
    if(wall.exposure>0.0){s.reliefSun=mix(s.reliefSun,causticSun,wall.exposure*.85);}
    return contactSurface(i,mireSurface(i,s),i.rgb.g,i.rgb.b);
  }
  let collar=i.mat>=6u && i.mat<=9u;
  let parentKind=select(i.mat,(i.mat-6u)>>1u,collar);
  let parent=barkSurface(i.world,i.woodLocal,i.uv,deltaX,deltaY,basis,i.rgb,parentKind==1u);

  if(!collar) {
    // A downed stem's local height is not height above the root collar: lift
    // it out of the basal moss zone and let the prop material grow its moss.
    let colonyP=i.woodLocal.xyz+select(vec3f(0),vec3f(0,2.0,0),i.prop.w>0.5);
    let bark=barkColonies(parent,colonyP,i.world,n,select(1.0,0.0,parentKind==1u));
    if(i.mat==0u && i.prop.w<.5){return contactSurface(i,bark,1.0,1.0);}
    return bark;
  }
  let uv2=i.otherChart.xy;
  let dx2=dpdx(uv2); let dy2=dpdy(uv2);
  let basis2=surfaceFrame(n,dpdx(i.world),dpdy(i.world),dx2,dy2);
  let child=barkSurface(i.world,i.woodLocal,uv2,dx2,dy2,basis2,i.otherTint,((i.mat-6u)&1u)==1u);
  let weight=smoothstep(0.0,1.0,i.otherChart.z);
  let joined=Surface(mix(parent.albedo,child.albedo,weight),normalize(mix(parent.normal,child.normal,weight)),
                 mix(parent.rough,child.rough,weight),mix(parent.ao,child.ao,weight),0,1,mix(parent.reliefSun,child.reliefSun,weight));
  return barkColonies(joined,i.woodLocal.xyz+select(vec3f(0),vec3f(0,2.0,0),i.prop.w>0.5),i.world,n,mix(select(1.0,0.0,parentKind==1u),select(1.0,0.0,((i.mat-6u)&1u)==1u),weight));
}
${rootContactWGSL}
${litterContactWGSL}
fn coverage(alpha:f32)->f32 {return clamp(alpha*1.12,0.0,1.0);}
// Blades brushing the virtual eye can cover hundreds of pixels even at
// botanical scale. Fade their screen coverage in metres, including the fine
// woody axis, so touching a shoot does not reveal a bare floating stick.
fn shootProximity(world:vec3f)->f32 {
  return smoothstep(.10,.25,length(world-frame.eyeTime.xyz));
}
fn nearShootCoverage(i:Varying)->f32 {
  if(i.mat!=2u && i.mat!=5u && i.mat!=13u && i.mat!=14u){return 1.0;}
  return shootProximity(i.world);
}
fn canopyAmbient(s:Surface,sky:f32)->f32 {
  // Residual diffuse bounce remains between overlapping sprays when only a
  // small part of the upper hemisphere is visible through the needles.
  return mix(mix(.54,.18,s.leaf),1.0,clamp(sky,0.0,1.0));
}
@fragment fn fsLit(i:Varying,@builtin(front_facing) front:bool)->@location(0) vec4f {
  var s=rootPatina(i,surface(i,front));
  if(i.prop.w>0.5 && i.mat!=10u){s=propWood(i,s);}
  if(i.skyLight<0.0 && i.prop.w<0.5 && (i.mat==3u || (i.mat==10u && i.uv.x<0.0))){s.ao*=depositSky(i.world);}
  s.ao*=canopyAmbient(s,abs(i.skyLight)); let alpha=coverage(s.alpha);
  if(alpha<.012) { discard; }
  if(i.mat==2u || i.mat==5u || i.mat==13u || i.mat==14u) {
    let mask=foliageMask4(nearShootCoverage(i),vec2u(i.clip.xy),coverageLayer(i.layerSeed));
    if((mask&1u)==0u){discard;}
  }
  var radiance=shade(s,i.world,normalize(i.normal),i.mat==5u,i.skyLight<0.0);
  if(${SOIL.diag&4 ? 'true' : 'false'} && i.mat==3u && i.prop.w<0.5) {radiance=s.albedo*3.4;}
  // Distinct HDR markers separate fully covered soil and scanned debris.
  // An MSAA boundary mixes the values and retains ordinary reprojection.
  let land=(i.mat==3u && i.prop.w<0.5) || (i.mat==10u && i.uv.x<0.0);
  let deposit=i.mat==10u && i.uv.x>=2.0;
  let tag=select(select(alpha,2.0,land),3.125,deposit);
  return vec4f(atmosphere(radiance,i.world),tag);
}
struct Masked { @location(0) color:vec4f, @builtin(sample_mask) mask:u32 }
@fragment fn fsLeaf(i:Varying,@builtin(front_facing) front:bool)->Masked {
  var s=rootPatina(i,surface(i,front)); s.ao*=canopyAmbient(s,abs(i.skyLight));
  var mask=foliageMask4(coverage(s.alpha)*nearShootCoverage(i),vec2u(i.clip.xy),coverageLayer(i.layerSeed));
  if(i.lod.y!=0.0) {
    let fine=foliageMask4(i.lod.x,vec2u(i.clip.xy),coverageLayer(u32(i.lod.z)));
    mask &= select(15u^fine,fine,i.lod.y>0.0);
  }
  if(mask==0u){discard;}
  var radiance=shade(s,i.world,normalize(i.normal),i.mat==5u,i.skyLight<0.0);
  if(${SOIL.diag&4 ? 'true' : 'false'} && i.mat==3u && i.prop.w<0.5) {radiance=s.albedo*3.4;}
  return Masked(vec4f(atmosphere(radiance,i.world),1),mask);
}
// The four shoot materials only need these interpolation planes. The public
// mesh, atlas capture and diagnostic shaders keep the general material layout.
struct FoliageVarying {
  @builtin(position) @invariant clip:vec4f,
  @location(0) @interpolate(perspective,centroid) world:vec3f,
  @location(1) @interpolate(perspective,centroid) normal:vec3f,
  @location(2) @interpolate(perspective,centroid) uv:vec2f,
  @location(3) @interpolate(perspective,centroid) rgb:vec3f,
  @location(4) @interpolate(flat) mat:u32,
  @location(7) @interpolate(flat) layerSeed:u32,
  @location(8) @interpolate(perspective,centroid) skyLight:f32,
  @location(9) @interpolate(flat) lod:vec3f,
}
fn shootWorld(i:ShootInput)->vec3f {
  var world=mat3x3f(i.a.xyz,i.b.xyz,i.c.xyz)*i.p+i.d.xyz;
  if(i.props.x>=0.0){world+=windOffset(world);}
  return world;
}
struct ShootSunVarying {
  @builtin(position) clip:vec4f, @location(2) @interpolate(perspective,centroid) uv:vec2f,
}
@vertex fn shootSunVertex(i:ShootInput)->ShootSunVarying {
  return ShootSunVarying(frame.viewProjection*vec4f(shootWorld(i),1),i.uv);
}
@vertex fn foliageVertex(i:ShootInput)->FoliageVarying {
  var o:FoliageVarying;
  let world=shootWorld(i);
  o.clip=frame.viewProjection*vec4f(world,1); o.world=world;
  o.normal=transformedNormal(i.a.xyz,i.b.xyz,i.c.xyz,i.nSky.xyz);
  o.uv=i.uv; o.rgb=(i.tint.rgb*i.tint.rgb*1.6)*vec3f(i.a.w,i.b.w,i.c.w);
  o.mat=i.id & 15u;
  o.layerSeed=(i.id>>4u)^foliageHash(bitcast<u32>(i.d.x)^bitcast<u32>(i.d.y)^bitcast<u32>(i.d.z));
  o.skyLight=(i.nSky.w*.5+.5)*abs(i.props.x); o.lod=i.props.yzw;
  return o;
}
override projectedTier:i32 = -1;
fn shootLodMask(inputMask:u32,lod:vec3f,pixel:vec2u)->u32 {
  var mask=inputMask;
  if(lod.y!=0.0) {
    let fine=foliageMask4(lod.x,pixel,coverageLayer(u32(lod.z)));
    mask &= select(15u^fine,fine,lod.y>0.0);
  }
  return mask;
}
struct PhysicalDepthVarying {
  @builtin(position) @invariant clip:vec4f,
  @location(0) @interpolate(perspective,centroid) world:vec3f,
  @location(7) @interpolate(flat) layerSeed:u32,
  @location(9) @interpolate(flat) lod:vec3f,
}
@vertex fn physicalDepthVertex(i:ShootInput)->PhysicalDepthVarying {
  let world=shootWorld(i);
  let seed=(i.id>>4u)^foliageHash(bitcast<u32>(i.d.x)^bitcast<u32>(i.d.y)^bitcast<u32>(i.d.z));
  return PhysicalDepthVarying(frame.viewProjection*vec4f(world,1),world,seed,i.props.yzw);
}
@fragment fn fsPhysicalDepth(i:PhysicalDepthVarying)->@builtin(sample_mask) u32 {
  let pixel=vec2u(i.clip.xy);
  let mask=foliageMask4(shootProximity(i.world),pixel,coverageLayer(i.layerSeed));
  return shootLodMask(mask,i.lod,pixel);
}
@fragment fn fsStandWoodDepth(i:Varying)->@builtin(sample_mask) u32 {
  let pixel=vec2u(i.clip.xy);
  let mask=foliageMask4(nearShootCoverage(i),pixel,coverageLayer(i.layerSeed));
  return shootLodMask(mask,i.lod,pixel);
}
@fragment fn fsPhysical(i:Varying)->Masked {
  var s=physicalShoot(i.world,i.normal,i.uv,i.rgb,i.mat);
  s.ao*=canopyAmbient(s,i.skyLight);
  let pixel=vec2u(i.clip.xy);
  let alpha=foliageMask4(shootProximity(i.world),pixel,coverageLayer(i.layerSeed));
  let mask=shootLodMask(alpha,i.lod,pixel);
  if(mask==0u){discard;}
  let radiance=shade(s,i.world,normalize(i.normal),false,false);
  return Masked(vec4f(atmosphere(radiance,i.world),1),mask);
}
fn foliageTexel(atlas:bool,uv:vec2f,dx:vec2f,dy:vec2f)->vec4f {
  if(atlas){return textureSampleGrad(foliageColor,leafSampler,uv,dx,dy);}
  return vec4f(1);
}
fn foliageSampleMask(i:FoliageVarying,alpha:f32)->u32 {
  let pixel=vec2u(i.clip.xy);
  let mask=foliageMask4(coverage(alpha)*shootProximity(i.world),pixel,coverageLayer(i.layerSeed));
  return shootLodMask(mask,i.lod,pixel);
}
@fragment fn fsProjectionDepth(i:FoliageVarying)->@builtin(sample_mask) u32 {
  let texel=foliageTexel(true,i.uv,dpdx(i.uv),dpdy(i.uv));
  return foliageSampleMask(i,texel.a);
}
@fragment fn fsMixedDepth(i:FoliageVarying)->@builtin(sample_mask) u32 {
  // Individual-axis projections include solid wood with its own UV chart.
  let texel=foliageTexel(i.mat==5u,i.uv,dpdx(i.uv),dpdy(i.uv));
  return foliageSampleMask(i,texel.a);
}
@fragment fn fsFoliage(i:FoliageVarying,@builtin(front_facing) front:bool,@builtin(sample_mask) covered:u32)->Masked {
  let atlas=projectedTier==1 || (projectedTier<0 && i.mat==5u);
  let dx=dpdx(i.uv); let dy=dpdy(i.uv);
  let a=foliageTexel(atlas,i.uv,dx,dy);
  let mask=foliageSampleMask(i,a.a);
  if((mask & covered)==0u){discard;}
  let n=normalize(i.normal);
  var s:Surface;
  if(atlas) {
    let basis=surfaceFrame(n,dpdx(i.world),dpdy(i.world),dx,dy);
    s=projectedShoot(i.uv,dx,dy,basis,front,i.rgb,a);
  } else {
    s=physicalShoot(i.world,i.normal,i.uv,i.rgb,i.mat);
  }
  s.ao*=canopyAmbient(s,i.skyLight);
  let radiance=shade(s,i.world,n,atlas,false);
  return Masked(vec4f(atmosphere(radiance,i.world),1),mask);
}
@fragment fn fsShadowAlpha(i:ShootSunVarying) {
  let a=textureSample(foliageColor,leafSampler,i.uv).a;
  if(a<.29) { discard; }
}
${captureTransferWGSL}
`;

export const sceneShader = sceneShaderFor(false);

export const skyShader = globals+screenTriangle(0)+/* wgsl */ `
@group(1) @binding(6) var leafSampler:sampler;
${environmentWGSL}
@fragment fn fsSky(@builtin(position) p:vec4f)->@location(0) vec4f {
  let uv=p.xy/frame.screen.xy*2.0-1.0;
  let dir=normalize(frame.forward.xyz+frame.right.xyz*uv.x*frame.right.w-frame.up.xyz*uv.y*frame.up.w);
  return vec4f(daylightSky(dir),1.0);
}`;

export const postShader=fullScreenVertex+/* wgsl */ `
@group(0) @binding(0) var hdr:texture_2d<f32>;
@group(0) @binding(1) var<storage,read> exposure:array<f32>;
fn aces(x:vec3f)->vec3f { return clamp(x*(2.51*x+.03)/(x*(2.43*x+.59)+.14),vec3f(0),vec3f(1)); }
fn srgb(c:vec3f)->vec3f {return select(1.055*pow(c,vec3f(1.0/2.4))-.055,12.92*c,c<=vec3f(.0031308));}
@fragment fn fsPost(@builtin(position) p:vec4f)->@location(0) vec4f {
  let color=textureLoad(hdr,vec2i(p.xy),0).rgb*exposure[0];
  let dither=fract(52.9829189*fract(dot(p.xy,vec2f(.06711056,.00583715))))-.5;
  return vec4f(srgb(aces(color)) + dither/255.0,1);
}`;
