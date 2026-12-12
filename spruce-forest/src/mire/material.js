// The opt-in layer lives in the two existing mipped contact texture arrays.
// Legacy pipelines specialize away this material.
//
// R4: the living carpet is a height field of Sphagnum cushion lobes
// (0.1–0.4 m) and capitulum clusters (5–8 cm) on top of the meshed hummocks.
// Near the eye it is ray-marched (parallax occlusion) and self-shadowed
// toward the sun; farther away the same lobes shade through their normals and
// filtered cavity. Colour follows the lobes and the generator's zones (vertex
// moss and crest): pale dry hummock tops, wine-red and rust Sphagnum on the
// crests, ochre/green lawns, saturated green hollow carpets and dark peat in
// the troughs. Only true hollow troughs hold small glossy water films.
// Profiling switch (?mireRelief=0) removes the ray-marched relief only.
const RELIEF=new URLSearchParams(globalThis.location?.search??'').get('mireRelief')!=='0';
export const mireMaterialWGSL = /* wgsl */ `
override mireLayer:i32 = -1;
fn mireHash(c:vec2f)->vec4f {
  var p=fract(vec4f(c.xyxy)*vec4f(.1031,.1030,.0973,.1099));
  p+=dot(p,p.wzxy+33.33);
  return fract((p.xxyz+p.yzzw)*p.zywx);
}
// Smoothly merged rounded cushions on a jittered lattice: x height 0..1
// (lobe crown 1), y the owning lobe's identity, zw the gradient (1/m).
// The two highest lobes blend over a soft seam, so neighbouring cushions
// meet in rounded valleys instead of crack-like creases.
fn mireLobes(p:vec2f,cell:f32,salt:f32)->vec4f {
  let q=p/cell; let base=floor(q);
  var b1=0.0; var b2=0.0; var id=0.0; var g1=vec2f(0.0); var g2=vec2f(0.0);
  for(var j=-1;j<=1;j++) {
    for(var k=-1;k<=1;k++) {
      let c=base+vec2f(f32(k),f32(j));
      let r=mireHash(c+vec2f(salt,-salt));
      let rad=.66+.48*r.z;
      let d=(q-c-(vec2f(.2)+.6*r.xy))/rad;
      let e=1.0-dot(d,d);
      if(e>0.0) {
        let a=.50+.50*r.w;
        let h=a*e*(2.0-e);
        let g=a*(2.0-2.0*e)*(-2.0*d)/(rad*cell);
        if(h>b1){b2=b1;g2=g1;b1=h;g1=g;id=r.w;}
        else if(h>b2){b2=h;g2=g;}
      }
    }
  }
  let kk=.30;
  let t=clamp(.5+.5*(b1-b2)/kk,0.0,1.0);
  let m=max(kk-(b1-b2),0.0);
  return vec4f(b1+m*m/(4.0*kk),id,mix(g2,g1,t));
}
const mireCell=.21;
const mireHeadCell=.062;
// Irregular, interlocking cushion outlines (no round discs).
fn mireWarp(p:vec2f)->vec2f {
  return p+vec2f(.045*sin(p.y*11.3+2.0*sin(p.x*5.1))+.02*sin(p.x*23.0+p.y*7.0),
                 .045*sin(p.x*10.7+2.0*sin(p.y*4.7))+.02*sin(p.y*21.0-p.x*9.0));
}
fn mireCoarse(p:vec2f)->f32 {return mireLobes(mireWarp(p),mireCell,17.0).x;}
fn mireSurface(i:Varying, floorMaterial:Surface)->Surface {
  return mireSurfaceDetail(i,floorMaterial,${RELIEF});
}
fn mireSurfaceDetail(i:Varying, floorMaterial:Surface, relief:bool)->Surface {
  if (mireLayer<0 || i.woodLocal.x<.001) {return floorMaterial;}
  let wet=i.woodLocal.x;
  let mossCover=i.woodLocal.y;
  let crest=i.woodLocal.z;
  let world=i.world;
  let footprint=max(length(dpdx(world)),length(dpdy(world)));
  let view=world-frame.eyeTime.xyz;
  let dist=length(view);
  let n0=normalize(i.normal);
  // Amplitudes by habitat: tall convex cushions on hummocks and lawns, a low
  // even carpet in hollows. The lattice fades before it would alias.
  let cushion=smoothstep(.05,.70,mossCover)*(.40+.60*crest);
  let lobeDetail=select(0.0,1.0-smoothstep(mireCell*.10,mireCell*.40,footprint),relief);
  let headDetail=select(0.0,1.0-smoothstep(mireHeadCell*.12,mireHeadCell*.45,footprint),relief);
  let amp1=(.006+.026*cushion)*lobeDetail;
  let amp2=(.003+.006*smoothstep(.1,.6,mossCover))*headDetail;
  var xz=world.xz;
  // Parallax occlusion inside 6 m: march the view ray down from the lobe
  // crowns (the mesh) to the first lobe surface it meets.
  let pom=amp1*(1.0-smoothstep(4.0,6.0,dist));
  if(pom>.0015) {
    let dir=view/dist;
    let down=max(.16,-dot(dir,n0));
    let span=pom/down;
    let stepT=span/6.0;
    var prevT=0.0; var prevGap=-pom*(1.0-mireCoarse(xz));
    var hitT=span;
    for(var si=1;si<=6;si++) {
      let t=stepT*f32(si);
      let gap=t*down-pom*(1.0-mireCoarse(world.xz+dir.xz*t));
      if(gap>=0.0) {
        hitT=prevT+stepT*clamp(-prevGap/max(1e-5,gap-prevGap),0.0,1.0);
        break;
      }
      prevT=t; prevGap=gap;
    }
    xz=world.xz+dir.xz*hitT;
  }
  var lobe=vec4f(.62,.5,0.0,0.0);
  var head=vec4f(.55,.5,0.0,0.0);
  if(lobeDetail>0.0){lobe=mireLobes(mireWarp(xz),mireCell,17.0);}
  if(headDetail>0.0){head=mireLobes(xz,mireHeadCell,5.0);}
  let h1=mix(.62,min(lobe.x,1.0),lobeDetail);
  let h2=mix(.55,head.x,headDetail);
  let grad=amp1*lobe.zw+amp2*head.zw;
  // Self-shadow toward the sun across neighbouring lobes (inside 20 m).
  var shadow=1.0;
  let sun=frame.sun.xyz;
  let flatLen=length(sun.xz);
  let shadowRange=1.0-smoothstep(12.0,20.0,dist);
  if(amp1*shadowRange>.002 && sun.y>0.0 && flatLen>.05) {
    let toward=sun.xz/flatLen;
    let rise=sun.y/flatLen;
    let start=amp1*h1;
    for(var si=1;si<=3;si++) {
      let run=mireCell*.34*f32(si);
      let block=amp1*mireCoarse(xz+toward*run)-(start+run*rise);
      shadow=min(shadow,1.0-smoothstep(0.0,.004,block));
    }
    shadow=mix(1.0,shadow,shadowRange);
  }
  // Pigment follows elevation and zone: olive saturated hollow carpets,
  // ochre/olive lawns, rust-brown crowns with pale dry capitula. Red
  // Sphagnum forms whole cushions (lobe identity), not contour bands.
  let el=crest+.26*(h1-.55);
  let hollowGreen=vec3f(.058,.080,.024);
  let lawnGreen=vec3f(.088,.098,.034);
  let lawnOchre=vec3f(.140,.104,.040);
  let wineRed=vec3f(.070,.030,.021);
  let crestRust=vec3f(.118,.066,.032);
  let crestPale=vec3f(.165,.124,.072);
  // Species intermingle across cushion seams. Pigment uses continuous
  // moisture and tissue variation rather than the nearest lobe's identity.
  let colony=turfNoise(xz*1.35+vec2f(18.5,73.0));
  let mottling=turfNoise(xz*5.7+vec2f(6.1,11.3));
  let lawn=mix(lawnGreen,lawnOchre,smoothstep(.23,.82,colony+.20*(mottling-.5)));
  var pigment=mix(hollowGreen,lawn,smoothstep(.08,.38,el));
  pigment=mix(pigment,crestRust,.74*smoothstep(.46,.86,el));
  let red=smoothstep(.53,.87,.7*colony+.30*mottling+.18*(crest-.5))*smoothstep(.20,.53,el);
  pigment=mix(pigment,wineRed,.62*red);
  pigment=mix(pigment,crestPale,.50*smoothstep(.78,1.05,el)*h1*(1.0-red));
  // Saturated low carpets are darker; capitula crowns catch more light.
  pigment*=mix(.80,1.0,smoothstep(.05,.45,el))*(.82+.36*h2)*(.86+.22*h1);
  // Photographed capitula pigment at centimetre scale on top.
  let at=(xz+vec2f(.14*sin(.63*xz.y),.13*sin(.74*xz.x)))/.235;
  let dx=dpdx(at); let dy=dpdy(at);
  let coat=textureSampleGrad(contactColor,tileSampler,at,mireLayer,dx,dy);
  let slopes=textureSampleGrad(contactDetails,tileSampler,at,mireLayer,dx,dy)*2.0-1.0;
  let tissue=dot(coat.rgb,vec3f(.25,.65,.1));
  pigment*=clamp(mix(1.0,tissue/.075,.5),.6,1.4);
  // Troughs between cushions hold brown fibrous litter and old sedge
  // straw everywhere; true dark peat only where hollows lose live moss.
  // The photographed fibre signal breaks every edge.
  let fibre=coat.a;
  let trough=1.0-smoothstep(.18,.55,h1+.30*(fibre-.5));
  let litter=trough*(.30+.45*(1.0-mossCover))*(1.0-.45*crest);
  let hollowness=(1.0-smoothstep(.12,.42,crest))*smoothstep(.35,.85,1.0-mossCover);
  let bare=max(litter*.85,hollowness*(1.0-smoothstep(.25,.62,h1+.25*(fibre-.5))));
  let straw=mix(vec3f(.060,.042,.024),vec3f(.105,.078,.042),fibre);
  let peat=mix(vec3f(.016,.011,.007),vec3f(.046,.029,.015),fibre)*(.85+.3*h2);
  var color=mix(pigment,mix(straw,peat,hollowness),bare);
  // Standing film only in genuine hollow troughs: small and broken up.
  let film=hollowness*smoothstep(.16,.03,h1)*smoothstep(.50,.72,mireHash(floor(xz/.7)).x)*lobeDetail;
  color*=1.0-.40*film;
  // Normals: mesh hummocks + lobe gradient + photographed leaf/fibre relief.
  var nrm=normalize(n0-vec3f(grad.x,0.0,grad.y));
  let leafXY=mix(slopes.xy*.70,slopes.zw,bare)*(1.0-film);
  let basis=surfaceFrame(nrm,dpdx(i.world),dpdy(i.world),dx,dy);
  nrm=normalize(basis*vec3f(leafXY,sqrt(max(.05,1.0-dot(leafXY,leafXY)))));
  nrm=normalize(mix(nrm,n0,film*.85));
  // Saturated moss is wet but rough; dry crowns rougher; peat smoother.
  var rough=mix(.48,.82,smoothstep(.25,.85,el));
  rough=mix(rough,mix(.62+.15*fibre,.40+.12*fibre,hollowness),bare);
  rough=mix(rough,.12,film);
  let cavity=mix(.66,1.0,smoothstep(.0,.55,h1))*mix(.86,1.0,h2);
  var s=floorMaterial;
  // Moisture darkens litter before living Sphagnum dominates the surface.
  let damp=wet*(1.0-wet);
  s.albedo=mix(s.albedo*(1.0-.76*damp),color*i.rgb.g,wet*wet*(2.0-wet));
  s.normal=normalize(mix(s.normal,nrm,wet));
  s.rough=mix(max(.24,s.rough-.20*damp),rough,wet);
  s.ao=mix(s.ao,cavity*i.rgb.b,wet);
  s.reliefSun=mix(s.reliefSun,s.reliefSun*shadow*mix(.84,1.0,smoothstep(.0,.4,h1)),wet);
  return s;
}
fn mireHead(i:Varying,n:vec3f)->Surface {
  // Register the same tissue, roughness and normal chart across the raised
  // branches and their continuous substrate. The UV fraction follows the
  // darker basal tissue around the tightly packed upper leaves.
  var shoot=i;
  shoot.woodLocal=vec4f(1.0,i.rgb.r,.5,0.0);
  shoot.normal=normalize(n+vec3f(0.0,.38,0.0));
  let base=Surface(vec3f(0),shoot.normal,.79,.78,0,1,1);
  var mat=mireSurfaceDetail(shoot,base,false);
  let tissue=clamp(i.uv.x,.40,1.08);
  mat.albedo*=.77+.22*tissue;
  mat.ao*=.72+.24*tissue;
  mat.rough=clamp(mat.rough+.045,.70,.90);
  return mat;
}
`;
