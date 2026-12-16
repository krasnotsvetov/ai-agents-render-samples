// All dimensions in the portrait space are millimetres. Neither camera
// motion nor the texel density changes the size of the microgeometry.
export const common=`
struct Camera {
 eye:vec4f, right:vec4f, up:vec4f, toward:vec4f,
 projection:vec4f, light:vec4f, material:vec4f, region:vec4f,
 lamp:vec4f, lampColor:vec4f, room:vec4f, focus:vec4f, scene:vec4f, finish:vec4f, gaze:vec4f, turn:vec4f, shift:vec4f,
 mount:mat4x4f,sole:array<vec4f,4>,cloth:vec4f, aperture:array<vec4f,7>,
}
struct Skin {
 p:vec4f, n:vec4f, chart:vec4f, paint:vec4f, aux:vec4f,
}
@group(0) @binding(0) var<uniform> cam:Camera;
// The inspection rig turns inside the stationary hall. Blend the yaw
// through the neck while a roll pivots the entire actor around the skull.
fn toLab(p:vec3f,amount:f32)->vec3f{
 let t=cam.turn;
 let x=mix(p.x,p.x*t.x+p.z*t.y,amount);
 let z=mix(p.z,p.z*t.x-p.x*t.y,amount);
 return vec3f(x*t.z-p.y*t.w,p.y*t.z+x*t.w,z)+cam.shift.xyz;
}
fn labInverse(p:vec3f)->vec3f{
 let t=cam.turn;
 let x=p.x*t.z+p.y*t.w;
 return vec3f(x*t.x-p.z*t.y,p.y*t.z-p.x*t.w,p.z*t.x+x*t.y);
}
// The head extends into the upper chest. Bind that section and its
// garments to the same eased rotation. Work in head space so the hair,
// eyes and lips remain rigidly attached to the skull.
fn cervical(p:vec3f)->vec3f{
 let u=clamp((-81.-p.y)/92.,0.,1.);
 let yaw=-atan2(cam.turn.y,cam.turn.x);
 let a=yaw*(u*u*(3.-2.*u));
 return vec3f(cos(a),sin(a),-yaw*6.*u*(1.-u)/92.);
}
fn turnY(v:vec3f,r:vec3f)->vec3f{
 return vec3f(v.x*r.x+v.z*r.y,v.y,v.z*r.x-v.x*r.y);
}
fn boundPoint(p:vec3f)->vec3f{
 if(p.y>=-81.||cam.turn.y==0.){return p;}
 return turnY(p,cervical(p));
}
fn boundNormal(p:vec3f,n:vec3f)->vec3f{
 if(p.y>=-81.||cam.turn.y==0.){return n;}
 let r=cervical(p);
 return normalize(turnY(n-vec3f(0.,r.z*(p.z*n.x-p.x*n.z),0.),r));
}
fn actorEye()->vec3f{return labInverse(cam.eye.xyz-cam.shift.xyz);}
fn cameraProject(p:vec3f)->vec4f{
 let d=p-cam.eye.xyz;
 let z=-dot(d,cam.toward.xyz);
 return vec4f(dot(d,cam.right.xyz)*cam.projection.x+z*cam.toward.w,dot(d,cam.up.xyz)*cam.projection.y+z*cam.right.w,
   (z-cam.projection.z)*cam.projection.w,z);
}
fn project(p:vec3f)->vec4f{return cameraProject(toLab(p,1.));}
fn bell(x:f32)->f32{return exp(-x*x);}
// Local marks remain attached to the rest chart under facial motion.
fn skinMarks(uv:vec2f)->vec2f{
 let l=cam.region.y>29.;
 let a=uv-select(vec2f(32.,-11.),vec2f(-33.,-18.),l);
 let b=uv-select(vec2f(-38.,-23.),vec2f(19.,-29.),l);
 let c=uv-select(vec2f(10.,34.),vec2f(34.,-22.),l);
 let d=uv-select(vec2f(-17.,-31.),vec2f(-22.,26.),l);
 let q=vec4f(dot(a,a),dot(b,b),dot(c,c),dot(d,d));
 let tint=dot(exp(-q*vec4f(.41,.37,.31,.98)),vec4f(.87,.41,.62,.637));
 let raised=dot(exp(-q*vec4f(1.42,1.8,1.82,2.4)),vec4f(.93,.38,.72,.86));
 return vec2f(tint,raised);
}
fn lipPoint(chart:vec4f)->vec2f{
 return vec2f(chart.w,chart.z);
}
fn lipUV(chart:vec4f)->vec2f{return lipPoint(chart)/vec2f(64,32)+.5;}
`
