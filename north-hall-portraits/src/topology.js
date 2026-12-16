import {common} from './common.js'

// Each undirected source edge owns its samples. Only the original mesh,
// edge incidence and a height field are read from disk. The GPU allocates
// the new vertices, the index stream and the arguments of the next passes.
export const topology=common+`
struct Counts {
 indices:atomic<u32>, instances:u32, first:u32, base:i32, firstInstance:u32,
 vertices:atomic<u32>, errors:atomic<u32>, baseVertices:u32,
 vGroups:vec3u, pad2:u32, tGroups:vec3u, pad3:u32,
}
@group(0) @binding(1) var<storage,read_write> v:array<Skin>;
@group(0) @binding(2) var<storage,read> edge:array<vec2u>;
@group(0) @binding(3) var<storage,read_write> spans:array<vec2u>;
@group(0) @binding(4) var<storage,read> face:array<u32>;
@group(0) @binding(5) var<storage,read_write> index:array<u32>;
@group(0) @binding(6) var<storage,read_write> total:Counts;
fn point(a:Skin,b:Skin,c:Skin,w:vec3f)->Skin{
 let q=a.p*w.x+b.p*w.y+c.p*w.z;
 let n=a.n*w.x+b.n*w.y+c.n*w.z;
 let t=a.chart*w.x+b.chart*w.y+c.chart*w.z;
 // A bounded projection into the three tangent planes. On a shared
 // edge the opposite weight is exactly zero. Do not bend the wet edge.
 let offset=a.n.xyz*(w.x*dot(q.xyz-a.p.xyz,a.n.xyz))
           +b.n.xyz*(w.y*dot(q.xyz-b.p.xyz,b.n.xyz))
           +c.n.xyz*(w.z*dot(q.xyz-c.p.xyz,c.n.xyz));
 let r=.5*offset*smoothstep(.04,1.05,abs(t.z));
 let p=vec4f(q.xyz-r*min(1.,.092/max(.00001,length(r))),q.w);
 return Skin(p,vec4f(normalize(n.xyz),n.w),t,a.paint*w.x+b.paint*w.y+c.paint*w.z,
  a.aux*w.x+b.aux*w.y+c.aux*w.z);
}
fn divisions(a:Skin,b:Skin)->u32{
 let p=(a.p.xyz+b.p.xyz)*.5;
 if(cam.material.x<=0.||cam.region.z<.5||p.y< -206.||p.y>87.){return 1u;}
 let zoom=cam.region.w;
 // Subdivide visible skin plus a guard band. Keep the whole base
 // surface for shadows. Both incident faces share this edge decision.
 let chord=length(a.p.xyz-b.p.xyz);
 if(zoom>2.65){
  let clip=project(boundPoint(p));
  let margin=7.6+chord;
  if(any(abs(clip.xy)>vec2f(clip.w*1.14)+cam.projection.xy*margin)){return 1u;}
  let facing=dot(a.n.xyz+b.n.xyz,normalize(actorEye()-p));
  if(facing< -.49){return 1u;}
 }
 if(p.z<26.||p.y< -92.||p.y>56.||abs(p.x)>65.){
  if(chord>10.||chord<.164||zoom<2.77||cam.region.z<1.5){return 1u;}
  if(zoom>5.87&&chord>2.65&&p.y< -67.&&p.y> -174.){return 4u;}
  if(chord*zoom>3.7){return 2u;}
  return 1u;
 }
 let d=lipPoint(.5*(a.chart+b.chart));
 let rim=abs(a.chart.z)+abs(b.chart.z)<.00001;
 if(rim||length(a.p.xyz-b.p.xyz)>4.){return 1u;}
 if(p.z>57.&&abs(p.x)<37.&&length(d/vec2f(cam.region.y+1.,13.4))<1.09){
  if(zoom>15.5&&cam.region.z>2.5&&length(d/vec2f(cam.region.y,11.8))<.998){return 8u;}
  if(zoom>5.7&&cam.region.z>1.5){return 4u;}
  if(zoom>1.73){return 2u;}
 }
 if(p.z>33.&&abs(p.x)<66.&&p.y> -64.&&p.y<54.&&zoom>3.32){
  let pix=length(a.p.xyz-b.p.xyz)*zoom;
  if(pix>8.3&&zoom>6.1&&cam.region.z>1.5&&abs(p.y+28.)<19.&&abs(p.x)<44.){return 4u;}
  if(pix>3.65){return 2u;}
 }
 return 1u;
}
@compute @workgroup_size(128)
fn edges(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;
 if(i>=arrayLength(&edge)){return;}
 let e=edge[i];
 let a=v[e.x];let b=v[e.y];
 let n=divisions(a,b);
 if(n==1u){spans[i]=vec2u(0,1);return;}
 let start=atomicAdd(&total.vertices,n-1u);
 if(start+n-1u>arrayLength(&v)){atomicAdd(&total.errors,1u);spans[i]=vec2u(0,1);return;}
 spans[i]=vec2u(start,n);
 for(var j=1u;j<n;j++){
  let t=f32(j)/f32(n);
  v[start+j-1u]=point(a,b,b,vec3f(1.-t,t,0.));
 }
}
fn eid(key:u32)->u32{return key&0x7fffffffu;}
fn knot(key:u32,k:u32)->u32{
 let e=eid(key);
 let s=spans[e];
 let i=select(k,s.y-k,(key>>31u)==1u);
 if(i==0u){return edge[e].x;}
 if(i==s.y){return edge[e].y;}
 return s.x+i-1u;
}
fn put(i:u32,a:u32,b:u32,c:u32){
 index[i]=a;index[i+1u]=b;index[i+2u]=c;
}
fn grid(e:vec3u,start:u32,n:u32,x:u32,y:u32)->u32{
 if(y==0u){return knot(e.x,x);}
 if(x+y==n){return knot(e.y,y);}
 if(x==0u){return knot(e.z,n-y);}
 let row=y-1u;
 return start+row*(n-2u)-row*(row-1u)/2u+x-1u;
}
@compute @workgroup_size(64)
fn triangles(@builtin(global_invocation_id) id:vec3u){
 let k=3u*id.x;
 if(k>=arrayLength(&face)){return;}
 let e=vec3u(face[k],face[k+1u],face[k+2u]);
 let sizes=vec3u(spans[eid(e.x)].y,spans[eid(e.y)].y,spans[eid(e.z)].y);
 let a=knot(e.x,0u);let b=knot(e.y,0u);let c=knot(e.z,0u);
 if(all(sizes==vec3u(1))){put(k,a,b,c);return;}
 // A transition fan joins different tessellation factors without a
 // hanging vertex. Both sides read the same edge samples in reverse.
 if(any(sizes!=sizes.xxx)){
  let center=atomicAdd(&total.vertices,1u);
  var dest=atomicAdd(&total.indices,3u*(sizes.x+sizes.y+sizes.z-1u));
  if(center>=arrayLength(&v)||dest+3u*(sizes.x+sizes.y+sizes.z-1u)>arrayLength(&index)){
   atomicAdd(&total.errors,1u);return;
  }
  v[center]=point(v[a],v[b],v[c],vec3f(1./3.));
  var first=true;
  for(var i=0u;i<3u;i++){for(var j=0u;j<sizes[i];j++){
   put(select(dest,k,first),knot(e[i],j),knot(e[i],j+1u),center);
   if(!first){dest+=3u;}first=false;
  }}
  return;
 }
 let n=sizes.x;
 let interior=(n-1u)*(n-2u)/2u;
 let start=atomicAdd(&total.vertices,interior);
 let count=3u*(n*n-1u);
 var dest=atomicAdd(&total.indices,count);
 if(start+interior>arrayLength(&v)||dest+count>arrayLength(&index)){atomicAdd(&total.errors,1u);return;}
 for(var y=0u;y<n;y++){
  for(var x=0u;x<n-y;x++){
   let i=grid(e,start,n,x,y);
   if(x>0u&&y>0u){
    v[i]=point(v[a],v[b],v[c],vec3f(f32(n-y-x),f32(x),f32(y))/f32(n));
   }
   let j=grid(e,start,n,x+1u,y);
   let h=grid(e,start,n,x,y+1u);
   if(x+y==0u){put(k,i,j,h);}else{put(dest,i,j,h);dest+=3u;}
   if(x+y+1u<n){
    put(dest,j,grid(e,start,n,x+1u,y+1u),h);dest+=3u;
   }
  }
 }
}
// Recover the original adjacency on-device if the adaptive mesh exceeds
// its fixed allocation. A demand spike must never drop the whole face.
@compute @workgroup_size(64)
fn finish(@builtin(local_invocation_index) lane:u32){
 if(atomicLoad(&total.errors)>0u){
  for(var i=lane;i<arrayLength(&face);i+=64u){
   let key=face[i];
   index[i]=edge[eid(key)][key>>31u];
  }
  if(lane==0u){
   atomicStore(&total.indices,arrayLength(&face));
   atomicStore(&total.vertices,total.baseVertices);
  }
 }
 if(lane!=0u){return;}
 total.vGroups=vec3u((atomicLoad(&total.vertices)+127u)/128u,1,1);
 total.tGroups=vec3u((atomicLoad(&total.indices)/3u+127u)/128u,1,1);
}
`
