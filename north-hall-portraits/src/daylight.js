// The same SH9 volume, sun direction and exposure as the North Hall
// reference. Probe coefficients are radiance for a unit Lambert surface.
export const grade=`
fn printHall(linearColor:vec3f)->vec3f{
 let c=max(vec3f(0.),linearColor*vec3f(.769,.768,.786)-.00125);
 let luma=dot(c,vec3f(.2126,.7152,.0722));
 let x=mix(c,vec3f(luma),.06+.16*smoothstep(.72,2.1,luma));
 let curve=(x*(2.32*x+.096))/(x*(2.31*x+.648)+.147);
 let color=pow(clamp(curve,vec3f(0.),vec3f(1.)),vec3f(.4545));
 return color+vec3f(.001,.0075,.014)*pow(max(vec3f(0.),1.-color),vec3f(1.61));
}
`
export const day=`
const daylight=vec3f(1.57165,1.3187,1.0679);
fn directShadow(w:vec3f,n:vec3f,zbuf:texture_depth_2d,cmp:sampler_comparison)->f32{
 let c=sunProjection(w+n*.0043);
 let st=c.xy*vec2f(.5,-.5)+.5;
 if(any(st<=vec2f(0.))||any(st>=vec2f(1.))||c.z<=.0||c.z>=1.){return 1.;}
 let metric=vec2f(1./21.64,1./18.62);
 let dim=vec2f(textureDimensions(zbuf));
 let rotation=mat2x2f(-.737368879,.675490294,-.675490294,-.737368879);
 var a=vec2f(1.,0.);
 let receiver=c.z-.000071;
 var gap=0.;var count=0.;
 for(var i=0u;i<10u;i++){
  a=rotation*a;
  let uv=st+a*sqrt((f32(i)+.2)*.1)*.056*metric;
  let d=25.*(receiver-textureLoad(zbuf,vec2i(uv*dim),0));
  if(d>.108){gap+=d;count+=1.;}
 }
 let penumbra=clamp(.0068*gap/max(1.,count),.0071,.091);
 let taps=select(6u,23u,penumbra>.0093);
 var value=0.;
 for(var i=0u;i<taps;i++){
  a=rotation*a;
  let r=sqrt((f32(i)+.35)/f32(taps))*penumbra;
  value+=textureSampleCompareLevel(zbuf,cmp,st+r*a*metric,receiver-r*.054);
 }
 return value/f32(taps);
}
fn shAt(field:texture_3d<f32>,linear:sampler,w:vec3f,n:vec3f)->vec3f{
 let f=clamp((w+.047*n-vec3f(-5.45,.08,-8.6))/vec3f(10.89,7.8,16.98),vec3f(0.),vec3f(1.));
 let p=(f*vec3f(24.,17.,37.)+.5)/vec3f(25.,18.,38.);
 let coefficients=array<f32,9>(1.,n.x,n.y,n.z,n.x*n.y,n.y*n.z,n.x*n.z,n.x*n.x-n.y*n.y,3.*n.z*n.z-1.);
 var value=vec3f(0.);var base=vec3f(0.);
 for(var j=0u;j<9u;j++){
  let energy=textureSampleLevel(field,linear,vec3f(p.xy,(p.z+f32(j))/9.),0.).rgb;
  if(j==0u){base=energy;}
  value+=coefficients[j]*energy;
 }
 return max(base*.196,value);
}
`
