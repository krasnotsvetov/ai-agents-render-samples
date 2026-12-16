import {common} from './common.js'
export const clay=common+`
@group(0) @binding(1) var<storage,read> v:array<Skin>;
struct Vary {
 @builtin(position) clip:vec4f, @location(0) p:vec3f, @location(1) normal:vec3f,
}
@vertex
fn vert(@builtin(vertex_index) id:u32)->Vary{
 let a=v[id];
 return Vary(project(boundPoint(a.p.xyz)),a.p.xyz,boundNormal(a.p.xyz,a.n.xyz));
}
fn linearToRGB(c:vec3f)->vec3f{
 return mix(12.92*c,1.055*pow(max(c,vec3f(0.)),vec3f(1./2.4))-.055,step(vec3f(.0031308),c));
}
@fragment
fn frag(f:Vary)->@location(0) vec4f{
 let plain=-normalize(cross(dpdx(f.p),dpdy(f.p)));
 let n=select(normalize(f.normal),plain,cam.material.y>1.5);
 let view=normalize(cam.eye.xyz-f.p);let light=cam.light.xyz;
 let diff=.113+.862*max(0.,dot(n,light))+.067*max(0.,n.y);
 let gloss=.069*pow(max(0.,dot(n,normalize(light+view))),17.);
 let c=vec3f(.559,.587,.62)*diff+gloss;
 return vec4f(linearToRGB(c),1.);
}

@group(0) @binding(2) var<storage,read> triangles:array<u32>;
struct Edge {
 @builtin(position) clip:vec4f, @location(0) normal:vec3f,
 @location(1) @interpolate(linear) bary:vec3f,
}
@vertex
fn lines(@builtin(vertex_index) i:u32)->Edge{
 let a=v[triangles[i]];
 var coord=vec3f(0.);
 coord[i%3u]=1.;
 return Edge(project(boundPoint(a.p.xyz)),boundNormal(a.p.xyz,a.n.xyz),coord);
}
@fragment
fn wire(f:Edge)->@location(0) vec4f{
 let width=fwidth(f.bary);
 let dist=f.bary/max(width,vec3f(.000001));
 let light=.27+.66*max(0.,dot(normalize(f.normal),cam.light.xyz));
 let fill=vec3f(.121,.155,.184)*light;
 let stroke=vec3f(.82,.862,.884)*light;
 let weight=smoothstep(.04,.77,min(dist.x,min(dist.y,dist.z)));
 let limit=clamp(.37/max(.001,max(width.x,max(width.y,width.z))),.18,1.);
 return vec4f(mix(fill,stroke,(1.-weight)*limit),1.);
}
`
