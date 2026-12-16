import {microgeometry} from './complexion.js'
import {common} from './common.js'

// The signed height is in millimetres. Compute both the undeformed and
// displaced face normals. Only their difference tilts the artist's
// original normals, preserving smooth seams on the lips, lids and ears.
export const relief=common+microgeometry+`
@group(0) @binding(1) var<storage,read_write> v:array<Skin>;
@group(0) @binding(2) var<storage,read> index:array<u32>;
@group(0) @binding(3) var<storage,read> size:array<u32>;
@group(0) @binding(4) var<storage,read_write> change:array<vec4f>;
@group(0) @binding(5) var<storage,read_write> area:array<atomic<i32>>;
@group(0) @binding(6) var lip:texture_2d<f32>;
@group(0) @binding(7) var linear:sampler;
@group(0) @binding(8) var<storage,read_write> check:array<atomic<i32>>;

fn hash(p:vec2f)->f32{
 var t=fract(vec3f(p.xyx)*vec3f(.1031,.103,.0973));
 t+=dot(t,t.yzx+33.33);
 return fract((t.x+t.y)*t.z);
}
fn noise(p:vec2f)->f32{
 let i=floor(p);let f=fract(p);let s=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2f(1,0)),s.x),mix(hash(i+vec2f(0,1)),hash(i+vec2f(1,1)),s.x),s.y)-.5;
}
fn skinHeight(a:Skin)->f32{
 let p=a.p.xyz;
 let x=abs(p.x); let y=p.y;
 let rest=dermis(a);
 let exposure=(1.-smoothstep(-2.,-.3,a.n.w))*smoothstep(-225.,-172.,rest.y)*
   (1.-smoothstep(66.,92.,rest.y));
 if(exposure<.001||abs(a.chart.z)<.00001){return 0.;}
 let pinna=clamp(a.aux.z,0.,1.);
 let face=smoothstep(29.,56.,rest.z)*(1.-smoothstep(56.,69.,abs(rest.x)))*
  (1.-pinna)*smoothstep(-115.,-86.,rest.y)*(1.-smoothstep(48.,61.,rest.y));
 let holes=folliclesAt(rest,a.n.xyz,zoneAt(rest,pinna),.0);
 let extra=neckDetail(rest);
 let qSide=rest.zy+vec2f(-.343,.723)*rest.x;
 let freckle=(.049*noise(qSide*.303)+.026*noise(qSide*.704))*(1.-.56*pinna);
 let sideRelief=extra.x+freckle+holes.height*cam.finish.y;
 if(face<.001){return exposure*sideRelief;}
 let uv=lipUV(a.chart);
 var h=0.;
 if(all(uv>vec2f(.01))&&all(uv<vec2f(.99))){
  let field=textureSampleLevel(lip,linear,uv,0.).a;
  h=(field-.5019608)*smoothstep(.04,.65,abs(a.chart.z));
 }
 let eye=smoothstep(0.,1.,length((vec2f(x,y)-vec2f(33.,0.))/vec2f(26.,14.))-.64);
 let skin=smoothstep(.71,1.12,length(lipPoint(a.chart)/vec2f(cam.region.y,13.)))*eye*smoothstep(1.,6.,abs(a.chart.z));
 let q=rest.xy+vec2f(.63,.261)*rest.z;
 let cheek=bell((x-39.)/24.)*bell((y+30.)/27.);
 let tuft=vec2f(q.x+.08*q.y,q.y-.24*q.x);
 let coarse=.103*noise(tuft*.206)+.051*noise(q*.443)+.029*noise(tuft*.826);
 let forehead=(1.-smoothstep(22.,51.,x))*smoothstep(19.,34.,y);
 let f=y+.00186*x*x+.34*sin(p.x*.18)+.87*noise(p.xy*.062);
 let lines=forehead*(-.063*bell((f-34.)/.716)-.047*bell((f-42.6)/.88)+.032*bell((f-35.3)/1.07));
 let under=y+12.6-.0098*(x-34.)*(x-34.)+.386*sin(x*.32);
 let lid=bell((x-38.)/13.)*(-.066*bell(under/.91)+.036*bell((under+1.8)/1.74));
 let returnLine=x-20.+.484*(y+43.)+.0047*(y+43.)*(y+43.)+.32*sin(.27*y);
 let fold=bell((y+53.)/13.1)*(-.079*bell(returnLine/.94)+.071*bell((returnLine-3.)/2.63));
 let detail=h+expressionRelief(rest)+skin*(coarse*(.61+.62*cheek)+lines+lid+fold+(.164*skinMarks(rest.xy).y+holes.height*smoothstep(3.,11.,cam.region.w))*cam.finish.y);
 return exposure*mix(sideRelief,detail*(1.-smoothstep(.0,.043,-a.aux.x)),face);
}
@compute @workgroup_size(128)
fn displace(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=size[5]){return;}
 let a=v[i];
 let h=skinHeight(a)*cam.material.x;
 change[i]=vec4f(a.n.xyz*h,h);
 v[i].p=vec4f(a.p.xyz+change[i].xyz,a.p.w);
 atomicMax(&check[0],i32(round(h*1000000.)));
 atomicMin(&check[1],i32(round(h*1000000.)));
 if(abs(h)>.001){atomicAdd(&check[2],1i);}
}
fn sum(i:u32,delta:vec3i){
 atomicAdd(&area[i*3u],delta.x);
 atomicAdd(&area[i*3u+1u],delta.y);
 atomicAdd(&area[i*3u+2u],delta.z);
}
@compute @workgroup_size(128)
fn integrate(@builtin(global_invocation_id) id:vec3u){
 let k=3u*id.x;if(k>=size[0]){return;}
 let a=index[k];let b=index[k+1u];let c=index[k+2u];
 let da=change[a];let db=change[b];let dc=change[c];
 if(abs(da.w)+abs(db.w)+abs(dc.w)<.000001){return;}
 let u=v[b].p.xyz-v[a].p.xyz;
 let w=v[c].p.xyz-v[a].p.xyz;
 let plain=cross(u-db.xyz+da.xyz,w-dc.xyz+da.xyz);
 let bent=cross(u,w);
 if(dot(plain,bent)<=0.&&dot(plain,plain)>1.e-12){atomicAdd(&check[3],1i);}
 if(dot(bent,bent)<1.e-12||dot(plain,plain)<1.e-12){return;}
 let diff=vec3i(round((normalize(bent)-normalize(plain))*65536.));
 sum(a,diff);sum(b,diff);sum(c,diff);
 atomicAdd(&area[3u*size[5]+a],1i);
 atomicAdd(&area[3u*size[5]+b],1i);
 atomicAdd(&area[3u*size[5]+c],1i);
}
@compute @workgroup_size(128)
fn normals(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=size[5]){return;}
 let n=atomicLoad(&area[3u*size[5]+i]);
 if(n<1){return;}
 let xyz=vec3i(atomicLoad(&area[3u*i]),atomicLoad(&area[3u*i+1u]),atomicLoad(&area[3u*i+2u]));
 let d=vec3f(xyz)/(65536.*f32(n));
 let old=v[i].n;
 v[i].n=vec4f(normalize(old.xyz+d),old.w);
}
`
