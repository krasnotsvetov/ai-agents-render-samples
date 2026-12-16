// The prefiltered probe is captured from the empty North Hall at
// (0.13, 2.14, -1.15) m. Lighting stays in linear radiance. Additional
// 16-square tiles hold the lobes wider than the last ordinary mip.
export const reflection=`
@group(0) @binding(22) var north:texture_2d<f32>;
@group(0) @binding(23) var reflectSampler:sampler;
fn faceLevel(ray:vec3f,m:f32)->vec3f{
 let a=abs(ray);
 var id=0.;var q=vec2f(0.);
 if(a.x>max(a.y,a.z)){
  id=select(3.,0.,ray.x>0.);
  q=vec2f(sign(ray.x)*ray.z,ray.y)/a.x;
 }else if(a.z>a.y){
  id=select(5.,2.,ray.z>0.);
  q=vec2f(-sign(ray.z)*ray.x,ray.y)/a.z;
 }else{
  id=select(4.,1.,ray.y>0.);
  q=vec2f(-ray.x,-sign(ray.y)*ray.z)/a.y;
 }
 let size=exp2(max(m,4.));
 let face=vec2f(id%3.,floor(id/3.));
 let offset=vec2f(48.*max(0.,4.-m),1024.-4.*size);
 let address=face*size+offset+.5*size+q*(.5*size-1.);
 return textureSampleLevel(north,reflectSampler,address/vec2f(768.,1024.),0.).rgb;
}
fn environment(r:vec3f,rough:f32)->vec3f{
 let a=clamp(rough,.028,1.);
 var lod=-2.*log2(1.16*a);
 if(a>=.8){lod=-2.+(1.-a)*5.;}
 else if(a>=.4){lod=-1.+(.8-a)*7.5;}
 else if(a>=.21){lod=2.+(.4-a)/.095;}
 lod=clamp(lod,-2.,8.);
 let lo=floor(lod);
 return mix(faceLevel(r,lo),faceLevel(r,min(lo+1.,8.)),fract(lod))*.83*cam.room.z;
}
// Split-sum fit to the integrated GGX visibility and Fresnel terms.
fn probeSpec(n:vec3f,v:vec3f,rough:f32,f0:vec3f)->vec3f{
 let nv=clamp(dot(n,v),0.,1.);
 let r=normalize(mix(reflect(-v,n),n,rough*rough));
 let c=vec4f(1.,.0425,1.04,-.04)+rough*vec4f(-1.,-.0275,-.572,.022);
 let t=min(c.x*c.x,exp2(-9.28*nv))*c.x+c.y;
 let power=vec2f(-1.04,1.04)*t+c.zw;
 return environment(r,rough)*max(vec3f(0.),f0*power.x+power.y);
}
`
