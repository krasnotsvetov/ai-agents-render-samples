// Each pore has a recessed core, a shallow rim and a separate oil response.
// The same physical field drives coarse displacement and the shading normal.
// The rest position persists through speech, blinks and subdivision.
export const microgeometry=`
fn dermis(a:Skin)->vec3f{return vec3f(a.chart.w,a.paint.zw);}
// Local muscle shortening drives the same crease on the subdivided
// surface and its sub-pixel derivative. Coordinates are in the rest chart.
fn expressionRelief(p:vec3f)->f32{
 if(p.z<25.||p.y< -77.||p.y>65.){return 0.;}
 let x=abs(p.x);let y=p.y;
 let side=smoothstep(-8.,8.,p.x);
 let ease=smoothstep(25.,57.,p.z)*(1.-smoothstep(54.,68.,x));
 let brow=smoothstep(.062,.812,mix(cam.expression.x,cam.expression.y,side));
 let squint=smoothstep(.066,.686,mix(cam.expression.z,cam.expression.w,side));
 let smile=smoothstep(.11,.87,mix(cam.cheeks.x,cam.cheeks.y,side));
 let knit=smoothstep(.13,.5,cam.cheeks.z);
 var relief=0.;
 if(y>7.){
  let span=bell((x-19.)/23.)*smoothstep(15.,26.,y);
  let u=y+.0039*x*x+.71*sin(.215*p.x+.32*side)-.58*side;
  let band=bell((u-34.6)/.613)+.72*bell((u-42.9-.81*cos(.16*p.x))/.73);
  let ridge=bell((u-35.96)/1.07)+.65*bell((u-44.3-.81*cos(.16*p.x))/1.12);
  let glabella=bell((x-5.8-.154*(y-17.))/.86)*bell((y-16.7)/7.);
  relief+=brow*span*(.073*ridge-.143*band)-.156*glabella*knit;
 }
 if(y<8. && x>13.){
  let j=x-47.;
  let eye=y+4.9+.43*sign(p.x)+.31*sin(.47*j);
  let fan=bell((eye+.29*j)/.47)+.68*bell((eye+.64*j+2.6)/.58);
  let crease=y+11.64-.016*(x-34.)*(x-34.)+.37*sin(x*.34);
  relief-=squint*(.112*fan*bell((j-7.7)/6.43)+.089*bell(crease/.77)*bell((x-36.)/12.));
  let fold=x-20.8+.495*(y+43.)+.0047*(y+43.)*(y+43.)+.31*sin(.29*y);
  relief+=smile*bell((y+54.)/16.)*smoothstep(13.,20.,x)*
   (.19*bell((fold-3.1)/2.54)-.177*bell(fold/1.26));
 }
 return relief*ease;
}
fn region(s:vec3f)->f32{
 let x=abs(s.x);let y=s.y;
 let nose=bell(x/16.8)*bell((y+31.)/17.);
 let cheek=bell((x-30.)/24.)*bell((y+27.)/20.);
 let brow=bell((y-39.)/24.);
 let tip=bell((x-33.)/20.)*bell((y+1.)/12.);
 let scale=select(1.,1.04,cam.finish.z>1.5);
 return clamp((.18+1.18*nose+.961*cheek+.497*brow)*scale,0.,1.07)*(1.-.94*tip)*
  smoothstep(25.,57.,s.z)*smoothstep(-102.,-88.,s.y)*(1.-smoothstep(54.,82.,s.y));
}
fn cavity(q:vec2f,zone:f32,mm:f32,pitch:f32)->vec4f{
 let t=q/mm;
 let cell=floor(t);
 let seed=hash(cell-2.37);
 let centre=.233+.534*vec2f(hash(cell+15.),hash(cell-2.1));
 let d=(fract(t)-centre)*mm;
 let ecc=vec2f(.94+.26*hash(cell+33.7),.951);
 let offset=d*ecc;
 let r2=dot(offset,offset);
 let coarse=smoothstep(.86,.986,seed);
 let radius=(.071+.062*seed+.054*coarse)*mm*(.864+.183*zone);
 let variance=radius*radius+.228*pitch*pitch;
 let edge=1.-smoothstep(.027,.054,r2/(mm*mm));
 let w=zone*(.14+.96*smoothstep(.077,.79,seed))*(.928+.271*noise(.21*cell))*(radius*radius/variance)*edge;
 let core=exp(-r2/variance);
 let rim=exp(-.395*r2/variance);
 let depth=(.029+.022*coarse)*mm;
 let h=depth*(.241*rim-1.11*core);
 let slope=d*ecc*ecc*(2.*depth/variance)*(1.11*core-.095*rim);
 let color=core*(.187+.091*seed+.155*smoothstep(.955,.997,hash(cell-14.9)));
 return vec4f(h,color,slope)*w;
}
fn microField(q:vec2f,zone:f32,pitch:f32)->vec4f{
 let a=cavity(q,zone,1.121,pitch);
 let m=mat2x2f(vec2f(.617,.787),vec2f(-.787,.617));
 let b=cavity(m*q,zone,.668,pitch);
 return a+vec4f(1.01*b.xy,.864*(b.zw*m));
}

// A rest-space triplanar field avoids the meridian seam and preserves
// the size of the pores on a vertical ear, a horizontal rim and the nape.
struct Follicles{height:f32,absorption:f32,slope:vec3f}
fn zoneAt(s:vec3f,ear:f32)->f32{
 let front=smoothstep(29.,64.,s.z)*smoothstep(-117.,-79.,s.y);
 let cheek=region(s);
 let edge=mix(.852,.941,smoothstep(-134.,-71.,s.y))-.117*ear;
 return mix(edge,max(.163,cheek),front);
}
fn folliclesAt(s:vec3f,n:vec3f,zone:f32,pitch:f32)->Follicles{
 if(zone<.002||pitch>.963){return Follicles(0.,0.,vec3f(0.));}
 let seed=cam.finish.z*vec3f(14.98,60.87,42.81);
 let q=s+seed;
 let w2=n*n;
 let w4=w2*w2;
 let w=w4/max(.0001,dot(w4,vec3f(1.)));
 var a=vec4f(0.);var b=vec4f(0.);var c=vec4f(0.);
 if(w.x>.008){
  a=microField(q.zy+.27*vec2f(noise(q.zy*.454),noise(q.yz*.417)),zone,pitch)*w.x;
 }
 if(w.y>.008){b=microField(q.xz,zone,pitch)*w.y;}
 if(w.z>.008){
  c=microField(q.xy+.35*vec2f(noise(q.xy*.386),noise(q.yx*.37)),zone,pitch)*w.z;
 }
 let h=a.xy+b.xy+c.xy;
 let g=vec3f(b.z+c.z,a.w+c.w,a.z+b.w);
 return Follicles(h.x,h.y,g);
}
fn neckDetail(s:vec3f)->vec3f{
 let neck=(1.-smoothstep(-104.,-57.,s.y))*smoothstep(-223.,-184.,s.y);
 let phase=select(0.,12.92,cam.finish.z>1.5);
 let q=vec2f(.62*s.x-.786*s.z,s.y)+phase;
 let dyn=1.04*noise(q*.083)+.23*noise(q*.51);
 let f=s.y+.024*s.x-.125*s.z+1.79*sin(.066*s.x+.032*s.z+phase)+dyn;
 let first=f+109.8-.61*phase+2.03*sin(.063*s.z+.019*s.x);
 let second=f+136.5-.82*phase+2.7*sin(.042*s.z+1.1);
 let fold=(bell(first/1.14)*.482+bell(second/1.49)*.813)*(.53+.66*noise(q*.049));
 let shoulder=(bell((first-1.6)/1.44)+bell((second-2.23)/2.3))*(.56+.51*noise(q*.093));
 let tissue=(.034*noise(q*.374)+.027*noise(q*.19));
 return neck*vec3f(tissue-.085*fold+.052*shoulder,.094*fold-.036*shoulder,.034*fold);
}
// Freckles are evaluated on a plane chosen by the local normal. Using
// one oblique projection would turn spots into stripes around the neck.
fn flecks(q:vec2f)->f32{
 let centre=floor(q);
 let d=fract(q)-vec2f(.214+.572*hash(centre+17.35),.223+.554*hash(centre-12.31));
 let seed=hash(centre+6.21);
 let t=dot(d,d)*(313.-238.*hash(centre-9.46));
 return (exp(-t)+.232*exp(-.173*t))*smoothstep(.691,.982,seed);
}
fn mottled(s:vec3f,w:vec3f)->vec3f{
 let a=s.xy+vec2f(.725,-.52)*s.z+cam.finish.z*39.12;
 let b=s.zy-vec2f(.19,-.75)*s.x;
 let chroma=noise(a*.081)+.72*noise(b*.052)+.39*noise(a*.276);
 let flush=noise(b*.145)+.63*noise(a*.266)+.27*noise(b*.691);
 let chart=.176*s+cam.finish.z*vec3f(9.124,11.38,-17.61);
 let pigment=dot(vec3f(flecks(chart.zy),flecks(chart.xz),flecks(chart.xy)),w);
 let broken=dot(vec3f(noise(chart.zy*2.83),noise(chart.xz*2.83),noise(chart.xy*2.83)),w);
 return vec3f(chroma+.63*broken,flush+.46*broken,pigment);
}
`
