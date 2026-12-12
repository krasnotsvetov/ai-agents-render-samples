import {globals,lighting} from '../engine/shaders.js';
import {FOLIAGE_COVERAGE_WGSL} from '../foliage-coverage.js';

// The plant layer is opaque before the lake's scene-colour/depth pass. A
// petiole, leaf or culm may cross the waterline in a single draw.
export const shorePlantShader=/* wgsl */ `
diagnostic(off, derivative_uniformity);
`+globals+FOLIAGE_COVERAGE_WGSL+/* wgsl */ `
@group(1) @binding(6) var leafSampler:sampler;
@group(3) @binding(0) var padTissue:texture_2d_array<f32>;
`+lighting+/* wgsl */ `
struct In {
  @location(0) p:vec3f, @location(1) nSky:vec4f, @location(2) uv:vec2f,
  @location(3) rgb:vec4f, @location(4) mat:u32, @location(5) a:vec4f,
  @location(6) b:vec4f, @location(7) c:vec4f, @location(8) d:vec4f, @location(10) props:vec4f,
}
struct Out {
  @builtin(position) @invariant clip:vec4f,
  @location(0) @interpolate(perspective,centroid) p:vec3f,
  @location(1) @interpolate(perspective,centroid) n:vec3f,
  @location(2) @interpolate(perspective,centroid) uv:vec2f,
  @location(3) @interpolate(perspective,centroid) rgb:vec3f,
  @location(4) @interpolate(flat) mat:u32, @location(5) @interpolate(flat) lod:vec3f,
  @location(6) wetHeight:f32,
}
fn plantPosition(i:In)->vec3f {
  var p=mat3x3f(i.a.xyz,i.b.xyz,i.c.xyz)*i.p+i.d.xyz;
  if(i.mat==5u && i.p.y<0.0){p.y=i.d.y+i.p.y*i.props.x;}
  if(i.mat<3u && frame.eyeTime.w!=0.0) {
    // Match D5's travelling gust, prevailing direction and frozen rest pose.
    let time=frame.eyeTime.w;
    let phase=fract(i.props.w*.000173)*3.0;
    let gust=.5+.5*sin(dot(i.d.xz,vec2f(.43,.27))-1.7*time)
                    *sin(dot(i.d.xz,vec2f(-.11,.37))-.6*time+phase);
    let above=max(0.0,p.y-i.d.y-i.props.x);
    let bend=above*above/(.7+above)*(.024+.11*gust);
    p+=vec3f(.87,-.022,.49)*bend;
  }
  return p;
}
@vertex fn shoreSun(i:In)->@builtin(position) vec4f {
  return frame.viewProjection*vec4f(plantPosition(i),1);
}
@vertex fn shoreVertex(i:In)->Out {
  var o:Out;
  o.p=plantPosition(i);
  o.clip=frame.viewProjection*vec4f(o.p,1);
  let cofactor=mat3x3f(cross(i.b.xyz,i.c.xyz),cross(i.c.xyz,i.a.xyz),cross(i.a.xyz,i.b.xyz));
  o.n=normalize(cofactor*i.nSky.xyz);
  o.rgb=i.rgb.rgb*i.rgb.rgb*1.6*vec3f(i.a.w,i.b.w,i.c.w);
  o.uv=i.uv; o.mat=i.mat; o.lod=i.props.yzw; o.wetHeight=o.p.y-i.d.y-i.props.x;
  return o;
}
fn leafMask(i:Out)->u32 {
  if(i.lod.y==0.0){return 15u;}
  let mask=foliageMask4(i.lod.x,vec2u(i.clip.xy),coverageLayer(u32(i.lod.z)));
  return select(15u^mask,mask,i.lod.y>0.0);
}
struct Color { @location(0) color:vec4f,@builtin(sample_mask) mask:u32 }
@fragment fn fsShorePlant(i:Out,@builtin(front_facing) front:bool)->Color {
  let n=normalize(i.n)*select(-1.0,1.0,front);
  var s=Surface(i.rgb,n,.68,.94,0.0,1.0,1.0);
  if(i.mat==3u || i.mat==6u) {
    // Photographed radial veins from a Nuphar leaf. Fold the two lobes
    // around the bearing midrib. small growth offsets differ with each side.
    let hemi=1.0-abs(2.0*i.uv.x-1.0);
    let oval=clamp(hemi+.018*sin(8.5*i.uv.y)*sin(hemi*3.14159)*sign(i.uv.x-.5),0.0,1.0);
    let chart=vec2f(oval,i.uv.y);
    let du=dpdx(chart); let dv=dpdy(chart);
    let tissue=textureSampleGrad(padTissue,leafSampler,chart,0,du,dv);
    let k=smoothstep(.04,.19,i.uv.y);
    // Primary vein at the distal axis of the Nuphar blade. Both the
    // folded lamina and its registered pigment terminate at the tip.
    let axis=(1.0-oval)*i.uv.y;
    let vein=(1.0-smoothstep(.005,.021+fwidth(axis),axis))
             *smoothstep(.06,.27,i.uv.y)*(1.0-.76*i.uv.y);
    let age=f32(foliageHash(u32(i.lod.z))&255u)/255.0;
    let pigment=mix(vec3f(.52,.63,.50),vec3f(.94,.84,.59),age);
    s.albedo*=pigment*exp2(2.35*(tissue.r-.50)*k);
    s.albedo=mix(s.albedo,s.albedo*vec3f(.74,.87,.72),vein);
    s.rough=select(.42+.20*tissue.b,.70+.13*tissue.b,i.mat==6u);
    let dx=dpdx(i.p); let dy=dpdy(i.p);
    let ax=cross(dy,n); let ay=cross(n,dx);
    let det=dot(dx,ax); let h=(tissue.g-.5)*.00096*k;
    let g=(ax*dpdx(h)+ay*dpdy(h))*sign(det)/max(1e-14,abs(det));
    s.normal=normalize(n-g*min(1.0,.22/max(.0001,length(g))));
    s.leaf=.18;
  } else if(i.mat==1u) {
    let edge=abs(i.uv.x*2.0-1.0);
    let line=cos(55.0*i.uv.x+.35*sin(i.uv.y*8.0));
    let fine=1.0-smoothstep(.016,.11,fwidth(i.uv.x));
    s.albedo*=1.0+.067*line*fine+.06*(1.0-edge);
    s.rough=.54+.14*edge;
    s.leaf=.61;
  } else if(i.mat==0u) {
    let rib=cos(81.68*i.uv.x); // longitudinal ridges of the culm
    let fine=1.0-smoothstep(.017,.13,fwidth(i.uv.x));
    s.albedo*=1.0+.055*rib*fine;
    let dry=smoothstep(-.02,.08,i.wetHeight);
    s.albedo*=mix(.68,1.0,dry); s.rough=mix(.31,.60,dry);
  } else if(i.mat==4u) {
    s.rough=.48; s.leaf=.18;
  } else if(i.mat==2u){
    s.rough=.86; s.leaf=.17;
  }
  return Color(vec4f(atmosphere(shade(s,i.p,n,false,true),i.p),1),leafMask(i));
}
@fragment fn fsShoreIds(i:Out)->@location(0) vec4f {
  if(countOneBits(leafMask(i))<2u){discard;}
  let d=u32(clamp(round(distance(i.p,frame.eyeTime.xyz)*1000.0),0.0,65535.0));
  return vec4f(vec3f(7.0,f32(d>>8u),f32(d&255u))/255.0,1);
}
`;
