// Yarn paths live on the fabric, in millimetres. Bake the periodic
// cross sections once on the GPU. RG = dH/du,dH/dv, B = height, A = lint.
// The same field drives tessellated vertices and filtered pixel shading.
const patternScale=`
fn yarnTile(layer:i32)->vec2f{
 return array<vec2f,4>(vec2f(14.08,13.44),vec2f(15.36,13.44),
                        vec2f(12.8,12.16),vec2f(12.16,11.52))[layer];
}
`
const yarns=patternScale+`
@group(0) @binding(0) var dst:texture_storage_2d_array<rgba8unorm,write>;
const turn=6.28318530718;
fn vary(x:vec2f)->f32{
 let i=vec2u(vec2i(x)&vec2i(511));
 var q=(i.x*0x3f785939u)^(i.y*0x4ab981abu);
 q=(q^(q>>15u))*0x7feb352du;
 q=(q^(q>>13u))*0x846ca68bu;
 return f32((q^(q>>16u))&65535u)/65535.-.5;
}
fn crown(d:f32)->f32{
 let r=clamp(1.-d*d,0.,1.);
 return sqrt(.023+.977*r)-.15166;
}
// Two legs of a jersey stitch meet under the traversing loop in the
// previous course. Model contact as the higher yarn, not additive waves.
fn jersey(cell:vec2f,rib:bool)->f32{
 let p=cell*vec2f(16.,24.);
 let x=abs(fract(p.x+.5)-.5);
 var h=-.103;
 for(var j=-1;j<1;j++){
  let y=fract(p.y)+f32(j);
  let u=clamp(y+.132,0.,1.);
  let line=.118+.218*u-.018*sin(turn*u);
  let d=length(vec2f((x-line)*.88,(y+.132-u)*.56));
  let yarn=crown(d/.182);
  let roll=.008*sin(3.*turn*(x+.93*y));
  let z=-.119+.201*yarn-.028*abs(2.*u-1.)+roll;
  let tuck=length(vec2f(.88*max(0.,x-.11),.56*(y+.107)));
  h=max(h,max(z,-.143+.145*crown(tuck/.16)));
 }
 if(rib){
  h=h*.71+.081*cos(p.x*turn*.5)-.014*cos(p.x*turn);
 }
 return h;
}
// Right-hand indigo 3/1 and finer brushed cotton 2/2 twills. Strands
// actually exchange order as the weft passes over the next warp.
fn woven(cell:vec2f,indigo:bool)->f32{
 let p=cell*32.;
 let r=fract(p+.5)-.5;
 let q=floor(p+.5);
 let weave=fract((q.x-q.y)*.25+.125);
 let a=cos(turn*(weave-.125-r.y*.25));
 let h=select(.01,.504,indigo);
 let e=-.085*tanh((a-h)*2.91);
 let warp=crown(r.x/.632);
 let weft=crown(r.y/.643);
 let over=-.145+e+.188*warp+.012*cos(turn*(p.x*3.+p.y));
 let under=-.154-e+.186*weft+.011*cos(turn*(p.y*4.-p.x));
 return (max(over,under)-.025)*select(.716,1.,indigo);
}
fn profile(uv:vec2f,l:i32)->f32{
 let slow=turn*uv;
 let d=uv+.0018*vec2f(sin(3.*slow.y+sin(slow.x))+.31*sin(9.*slow.x+14.*slow.y),
                   cos(3.*slow.x+sin(2.*slow.y))+.42*sin(11.*slow.y-9.*slow.x));
 if(l<2){return jersey(d,l==1);}
 return woven(d,l==2);
}
@compute @workgroup_size(8,8,1) fn bake(@builtin(global_invocation_id) id:vec3u){
 let loc=vec2f(id.xy);
 let l=i32(id.z);
 let p=(loc+.5)/512.;
 let e=vec2f(1./512.,0.);
 let h=profile(p,l);
 let disp=vec2f(profile(p+e.xy,l)-profile(p-e.xy,l),profile(p+e.yx,l)-profile(p-e.yx,l));
 let yarn=vary(loc);
 let fuzz=vary(loc+vec2f(93.,-71.));
 let slope=256.*disp/yarnTile(l)+vec2f(yarn,fuzz)*.137;
 let fibre=.50+.36*yarn+.209*fuzz+.13*sin(turn*dot(p,vec2f(133.,39.))+fuzz*2.);
 textureStore(dst,vec2i(id.xy),l,vec4f(.5+slope*.4,.5+h*2.5,fibre));
}
`
export async function weaveAtlas({module,device,group,mips}){
 const T=GPUTextureUsage
 const cloth=device.createTexture({label:'Jersey, rib, denim and cotton yarn paths',size:[512,512,4],mipLevelCount:10,
  format:'rgba8unorm',usage:T.STORAGE_BINDING|T.TEXTURE_BINDING|T.RENDER_ATTACHMENT})
 const m=await module('Bake interlaced yarns',yarns)
 const pipeline=await device.createComputePipelineAsync({label:'Weave and filter',layout:'auto',compute:{module:m,entryPoint:'bake'}})
 const encoder=device.createCommandEncoder()
 const pass=encoder.beginComputePass()
 pass.setPipeline(pipeline)
 pass.setBindGroup(0,group(pipeline,[[0,cloth.createView({dimension:'2d-array',mipLevelCount:1})]]))
 pass.dispatchWorkgroups(64,64,4)
 pass.end()
 device.queue.submit([encoder.finish()])
 mips(cloth)
 return cloth
}

export const clothMap=patternScale+`
@group(0) @binding(24) var weave:texture_2d_array<f32>;
fn weaveLayer(k:u32)->i32{
 if(k==26u){return 2;}
 if(k==12u){return 1;}
 return select(3,0,k==28u);
}
fn isWoven(k:u32)->bool{return k==12u||k==13u||k==14u||k==25u||k==26u||k==27u||k==28u||k==29u||k==30u;}
fn chartScale(k:u32)->vec2f{return vec2f(1.);}
fn patternUV(k:u32,uv:vec2f,aux:vec4f)->vec2f{return uv;}
fn stitchRow(d:f32,h:f32)->f32{
 let t=fract(h/3.18+.5)-.5;
 let q=length(vec2f((d-.04*sin(h*1.22))/.214,max(abs(t)-.32,0.)*9.));
 let cord=exp(-q*q)*(.237+.063*cos(6.283*t));
 let puncture=.161*exp(-d*d/.369-75.*(.5-abs(t))*(.5-abs(t)));
 return cord-puncture;
}
// Height of the fold at a seam, plus two separate lockstitch paths.
// Distances here were measured before draping and remain attached.
fn seamRelief(k:u32,sew:vec4f)->vec2f{
 if(all(abs(sew)<vec4f(.0001))){return vec2f(0.);}
 let hot=abs(sew.x)<abs(sew.z);
 let d=select(abs(sew.z),abs(sew.x),hot);
 let t=select(sew.w,sew.y,hot);
 if(d>=23.){return vec2f(0.);}
 let tuck=select(2.03,1.56,k==12u);
 let a=stitchRow(d-tuck,t);
 let b=select(stitchRow(d-tuck-3.85,t+.84),0.,k==12u);
 let raised=.332*bell((d-3.83)/2.75)-.226*bell(d/1.26);
 let pucker=.182*bell((d-6.)/6.81)*(sin(.397*t+.24*d)+.52*cos(.81*t-.36*d));
 let drawn=.193*bell((d-tuck)/.726);
 return vec2f(raised-drawn+pucker+a+b,max(0.,a+b));
}
`
