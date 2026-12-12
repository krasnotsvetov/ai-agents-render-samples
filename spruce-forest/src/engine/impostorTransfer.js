// Five azimuths at the scene sun's elevation. Each channel records reflected
// direct light after tracing its path through the original 3D crown.
export const SUN_VIEWS = 5;
export const DIRECT_RANGE = 2.0;

export const captureTransferWGSL = /* wgsl */ `
struct CaptureLights {
  matrices: array<mat4x4f, ${SUN_VIEWS}>,
  directions: array<vec4f, ${SUN_VIEWS}>,
}
@group(3) @binding(0) var<uniform> captureLights: CaptureLights;
struct Bake {
  @location(0) color: vec4f,
  @location(1) sun0123: vec4f,
  @location(2) sunColourCoverageDepth: vec4f,
  @builtin(sample_mask) mask: u32,
}
fn captureLuma(rgb: vec3f) -> f32 { return dot(rgb, vec3f(0.2126,0.7152,0.0722)); }
fn captureDirect(s: Surface, v: vec3f, l: vec3f) -> vec3f {
  let n = s.normal;
  let h = normalize(l+v);
  let nl = max(dot(n,l),0.0);
  let nv = max(dot(n,v),0.015);
  let vh = max(dot(v,h),0.0);
  let nh = max(dot(n,h),0.0);
  let a2 = pow(max(.24,s.rough),4.0);
  let den = nh*nh*(a2-1.0)+1.0;
  let d = a2/(3.14159*den*den);
  let g = .5/max(.001,nl*sqrt(nv*nv*(1.0-a2)+a2)+nv*sqrt(nl*nl*(1.0-a2)+a2));
  let f = .035+.965*pow(1.0-vh,5.0);
  let spec = min(.8,d*g*f*nl);
  return s.albedo*nl+needleTransmission(s,l,v)+vec3f(spec);
}
@fragment fn fsBake(i: Varying,@builtin(front_facing) front: bool) -> Bake {
  let s = surface(i,front);
  let mask = foliageMask4(coverage(s.alpha),vec2u(i.clip.xy),i.layerSeed);
  if(mask==0u){discard;}
  let view = normalize(frame.eyeTime.xyz-i.world);
  let geo = normalize(i.normal);
  let ao=canopyAmbient(s,i.skyLight)*s.ao;
  let canonicalSun=normalize(frame.sun.xz);
  var transfer:array<f32,${SUN_VIEWS}>;
  var sumSun=vec3f(0);var sumSky=vec3f(0);
  for(var k=0;k<${SUN_VIEWS};k++) {
    let light = captureLights.directions[k].xyz;
    let grazing = 1.0-max(0.0,dot(geo,light));
    let pos = captureLights.matrices[k]*vec4f(i.world+geo*(.004*grazing),1.0);
    let vis = sampleShadow(pos,k,.00017+.00030*grazing);
    let direct=vis*s.reliefSun*captureDirect(s,view,light)*vec3f(2.42,2.18,1.78)/${DIRECT_RANGE};
    transfer[k]=captureLuma(direct);
    sumSun+=direct;
    // At runtime the instance can have any yaw relative to the daylight probe.
    // Integrate the sky for the same rotations as the direct-light samples.
    let axis=normalize(light.xz);
    let rotate=vec2f(dot(canonicalSun,axis),canonicalSun.x*axis.y-canonicalSun.y*axis.x);
    let n=vec3f(dot(s.normal.xz,rotate),s.normal.y,dot(s.normal.xz,vec2f(-rotate.y,rotate.x)));
    let v=vec3f(dot(view.xz,rotate),view.y,dot(view.xz,vec2f(-rotate.y,rotate.x)));
    sumSky+=reflectedEnvironment(s.albedo,n,v,s.rough,ao);
  }
  var sky=sumSky/${SUN_VIEWS}.0;
  if(i.mat==5u){sky+=shootSkyReflection(view,s.rough,ao);}
  let meanSun=sumSun/${SUN_VIEWS}.0;
  // The target RGB channels encode sRGB; the two alpha slots are linear
  // UNORM. Stochastic rounding retains dim direct light through mip filters.
  let noise=(f32(foliageHash(u32(i.clip.x)+4099u*u32(i.clip.y))&65535u)/65535.0-.5)/255.0;
  var o:Bake;
  o.color=vec4f(sky,transfer[4]+noise);
  o.sun0123=vec4f(transfer[0],transfer[1],transfer[2],transfer[3]+noise);
  o.sunColourCoverageDepth=vec4f(meanSun.r,meanSun.b,1.0,1.0-i.clip.z);
  o.mask=mask;
  return o;
}
`;
