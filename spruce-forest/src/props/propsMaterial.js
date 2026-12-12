// Ground props (downed spruce stems, boulders and stones) share the scene's
// opaque surface pipeline. An instance whose seed slot is at least PROP_FLAG
// is a prop: its tint slot carries the fitted ground plane (height and two
// slopes about the instance origin) instead of a colour multiplier, and the
// seed carries the decay class and an instance variant.
import {SCAN_U} from './propMesh.js';
import {SURFACES} from '../surfaces.js';

export const PROP_FLAG = 1048576;
export const LITTORAL_FLAG = 2097152;
// Layer indices in the shared surface arrays, looked up by name so that
// trunk can insert or reorder layers without breaking the props.
const layerOf = (name) => {
  const i = SURFACES.findIndex((s) => s.name === name);
  if (i < 0) throw new Error(`surface layer "${name}" missing`);
  return i;
};
export const ROCK_LAYER = layerOf("rock");
const GROUND_LAYER = layerOf("ground");
export const PROP_ROCK_U = 64;
export const ROCK_REPEAT_METERS = 1.45;

export const propCode = (decay, variant) => PROP_FLAG + (decay & 7) + 8 * (variant & 0xffff);

// Vertex stage: called after the world position is known.
export const propVertexWGSL = /* wgsl */ `
fn propVarying(i:Input,world:vec3f)->vec4f {
  if(i.properties.w<${PROP_FLAG}.0){return vec4f(0);}
  let plane=vec3f(i.a.w,i.b.w,i.c.w);
  if(i.properties.w>=${LITTORAL_FLAG}.0){
    // Shore instances use the fitted grade along the fall direction and
    // reserve the third tint component for the body's actual surface level.
    let along=dot(world.xz-i.d.xz,normalize(i.a.xz));
    let code=i.properties.w-${LITTORAL_FLAG}.0;
    return vec4f(world.y-(plane.x+plane.y*along),code,fract(floor(code/8.0)*.6180339+.137),
                 32.0+clamp(world.y-plane.z,-12.0,12.0));
  }
  let ground=plane.x+plane.y*(world.x-i.d.x)+plane.z*(world.z-i.d.z);
  let code=i.properties.w-${PROP_FLAG}.0;
  return vec4f(world.y-ground,code,fract(floor(code/8.0)*.6180339+.137),1.0);
}
`;

export const propsWGSL = /* wgsl */ `
struct PropTri { color:vec3f, normal:vec3f, ao:f32, height:f32 }
// World-space triplanar projection with right-handed tangent frames per axis.
// Repeated instances of one rock shape receive different texture positions.
fn propTriplanar(p:vec3f,n:vec3f,layer:i32)->PropTri {
  var w=pow(abs(n),vec3f(8.0)); w/=max(1e-5,w.x+w.y+w.z);
  let s=select(vec3f(-1.0),vec3f(1.0),n>=vec3f(0.0));
  let ux=vec2f(-p.z*s.x,p.y); let uy=vec2f(p.x,-p.z*s.y); let uz=vec2f(p.x*s.z,p.y);
  let dxX=dpdx(ux); let dyX=dpdy(ux); let dxY=dpdx(uy); let dyY=dpdy(uy); let dxZ=dpdx(uz); let dyZ=dpdy(uz);
  var c=vec3f(0); var d=vec4f(0); var tn=vec3f(0);
  if(w.x>.002) {
    let cc=textureSampleGrad(albedos,tileSampler,ux,layer,dxX,dyX).rgb;
    let dd=vec4f(textureSampleGrad(normals,tileSampler,ux,layer,dxX,dyX).xy,textureSampleGrad(properties,tileSampler,ux,layer,dxX,dyX).rb);
    let t=dd.xy*2.0-1.0;
    c+=w.x*cc; d+=w.x*dd;
    tn+=w.x*(t.x*vec3f(0,0,-s.x)+t.y*vec3f(0,1,0));
  }
  if(w.y>.002) {
    let cc=textureSampleGrad(albedos,tileSampler,uy,layer,dxY,dyY).rgb;
    let dd=vec4f(textureSampleGrad(normals,tileSampler,uy,layer,dxY,dyY).xy,textureSampleGrad(properties,tileSampler,uy,layer,dxY,dyY).rb);
    let t=dd.xy*2.0-1.0;
    c+=w.y*cc; d+=w.y*dd;
    tn+=w.y*(t.x*vec3f(1,0,0)+t.y*vec3f(0,0,-s.y));
  }
  if(w.z>.002) {
    let cc=textureSampleGrad(albedos,tileSampler,uz,layer,dxZ,dyZ).rgb;
    let dd=vec4f(textureSampleGrad(normals,tileSampler,uz,layer,dxZ,dyZ).xy,textureSampleGrad(properties,tileSampler,uz,layer,dxZ,dyZ).rb);
    let t=dd.xy*2.0-1.0;
    c+=w.z*cc; d+=w.z*dd;
    tn+=w.z*(t.x*vec3f(s.z,0,0)+t.y*vec3f(0,1,0));
  }
  // Project the blended tangent slope onto the geometric tangent plane.
  let slope=tn-n*dot(tn,n);
  return PropTri(c,normalize(n+slope),d.b,d.a);
}

// Moss from the forest floor's moss scan (surface layer 1), projected from
// above and along the two horizontal axes. Returns albedo, normal, height.
struct PropMoss { color:vec3f, normal:vec3f, height:f32, ao:f32 }
fn propMossSample(p:vec3f,n:vec3f)->PropMoss {
  var w=pow(abs(n),vec3f(3.0)); w/=max(1e-5,w.x+w.y+w.z);
  let s=select(vec3f(-1.0),vec3f(1.0),n>=vec3f(0.0));
  let q=p*.5;
  let ux=vec2f(-q.z*s.x,q.y); let uy=vec2f(q.x,-q.z*s.y); let uz=vec2f(q.x*s.z,q.y);
  let dxX=dpdx(ux); let dyX=dpdy(ux); let dxY=dpdx(uy); let dyY=dpdy(uy); let dxZ=dpdx(uz); let dyZ=dpdy(uz);
  var c=vec3f(0); var pr=vec4f(0); var tn=vec3f(0);
  if(w.x>.01) {
    c+=w.x*textureSampleGrad(albedos,tileSampler,ux,${GROUND_LAYER},dxX,dyX).rgb;
    pr+=w.x*textureSampleGrad(properties,tileSampler,ux,${GROUND_LAYER},dxX,dyX);
    let t=textureSampleGrad(normals,tileSampler,ux,${GROUND_LAYER},dxX,dyX).xy*2.0-1.0;
    tn+=w.x*(t.x*vec3f(0,0,-s.x)+t.y*vec3f(0,1,0));
  }
  if(w.y>.01) {
    c+=w.y*textureSampleGrad(albedos,tileSampler,uy,${GROUND_LAYER},dxY,dyY).rgb;
    pr+=w.y*textureSampleGrad(properties,tileSampler,uy,${GROUND_LAYER},dxY,dyY);
    let t=textureSampleGrad(normals,tileSampler,uy,${GROUND_LAYER},dxY,dyY).xy*2.0-1.0;
    tn+=w.y*(t.x*vec3f(1,0,0)+t.y*vec3f(0,0,-s.y));
  }
  if(w.z>.01) {
    c+=w.z*textureSampleGrad(albedos,tileSampler,uz,${GROUND_LAYER},dxZ,dyZ).rgb;
    pr+=w.z*textureSampleGrad(properties,tileSampler,uz,${GROUND_LAYER},dxZ,dyZ);
    let t=textureSampleGrad(normals,tileSampler,uz,${GROUND_LAYER},dxZ,dyZ).xy*2.0-1.0;
    tn+=w.z*(t.x*vec3f(s.z,0,0)+t.y*vec3f(0,1,0));
  }
  let slope=tn-n*dot(tn,n);
  // The floor scan mixes moss with needles and soil. Keep its green cushions
  // and push the remainder toward the saturated moss of shaded boulders.
  let lum=dot(c,vec3f(.2126,.7152,.0722));
  let green=mix(vec3f(.042,.052,.020),vec3f(.088,.100,.036),clamp(lum/.12,0.0,1.4));
  var col=mix(green,c*vec3f(.90,1.0,.80),.55);
  // Drier cushions turn olive-brown; the tips of feather moss stay paler.
  let dry=smoothstep(.45,.85,surfaceFilteredNoise(p*1.3+vec3f(3.7,1.1,5.9)));
  col=mix(col,col*vec3f(1.22,1.02,.70),.6*dry);
  return PropMoss(col,normalize(n+1.25*slope),pr.b,pr.r);
}

// Procedural moss for fallen stems: cushions, clumps, shoots and leaf
// tips at 11 cm, 26 mm, 6 mm and 2.4 mm, so it never carries the floor
// scan's twigs. Shoot gaps are dark; drier cushions turn olive.
fn propMoss(world:vec3f,n:vec3f,variant:f32)->PropMoss {
  let o=vec3f(variant*17.0,variant*3.0,variant*11.0);
  let a=surfaceFilteredNoise(world*9.0+o);
  let b=surfaceFilteredNoise(world*38.0+o*1.7+vec3f(3.1,0,1.3));
  let c=surfaceFilteredNoise(world*160.0+vec3f(7.7,2.2,5.5));
  let d=surfaceFilteredNoise(world*420.0+vec3f(1.9,8.8,4.4));
  let height=.42*a+.30*b+.20*c+.08*d;
  var col=mix(vec3f(.030,.042,.011),vec3f(.098,.118,.030),clamp(b*.55+c*.45,0.0,1.0));
  let dry=smoothstep(.55,.85,surfaceFilteredNoise(world*2.3+o*.5+vec3f(5.0,1.0,2.0)));
  col=mix(col,col*vec3f(1.35,1.08,.70),.7*dry);
  col*=.50+.80*smoothstep(.2,.8,height);
  let normal=propBump(world,n,.004*a+.0025*b+.0012*c+.0004*d);
  return PropMoss(col,normal,height,mix(.55,1.0,smoothstep(.15,.75,height)));
}

fn propBump(world:vec3f,n:vec3f,height:f32)->vec3f {
  let rx=cross(dpdy(world),n);let ry=cross(n,dpdx(world));
  let det=dot(dpdx(world),rx);
  let grad=(dpdx(height)*rx+dpdy(height)*ry)/(select(-1.0,1.0,det>=0.0)*max(1e-14,abs(det)));
  return normalize(n-grad*min(1.0,.6/max(.001,length(grad))));
}

// Granite and gneiss boulders. The scan supplies mineral colour, crustose
// lichen and relief; lichen is kept on lit upper faces and thinned on the
// shaded flanks; edges are worn paler; moss cushions settle on the upper
// surface and in the shaded foot; the base carries soil and damp staining.
fn rockSurface(i:Varying)->Surface {
  let g=normalize(i.normal);
  let clearance=i.prop.x;
  let code=u32(i.prop.y+.5);
  let mossy=f32(code&7u)/7.0;
  let variant=i.prop.z;
  let cavity=clamp(i.uv.x-${PROP_ROCK_U}.0,0.0,1.0);
  let convex=i.uv.y;
  let p=i.world*(1.0/${ROCK_REPEAT_METERS})+vec3f(variant*37.1,variant*11.3,variant*23.9);
  let tri=propTriplanar(p,g,${ROCK_LAYER});
  var color=tri.color;
  let lum=dot(color,vec3f(.2126,.7152,.0722));
  // Lichen in the scan is yellow-green or pale grey-green over a neutral
  // grey rock. Measure that departure from neutral to control its cover.
  let chroma=(color.g-.5*(color.r+color.b))/max(.012,lum);
  let lichenScan=smoothstep(.06,.30,chroma);
  let up=g.y;
  let field=surfaceFilteredNoise(i.world*1.7+vec3f(variant*9.0,3.1,1.7));
  let fine=surfaceFilteredNoise(i.world*9.0+vec3f(4.2,variant*5.0,7.7));
  let exposure=smoothstep(-.35,.75,up+.35*(field-.5));
  let keep=clamp((.25+.85*exposure)*(.55+.9*variant)*(.75+.5*field),0.0,1.0);
  // Bare granite: neutral to slightly pink feldspar grey with dark mica specks.
  let grain=surfaceFilteredNoise(i.world*190.0+vec3f(1.3,7.1,2.2));
  let speck=smoothstep(.70,.84,surfaceFilteredNoise(i.world*420.0+vec3f(5.5,2.3,8.8)));
  let gray=clamp(lum,.10,.30)*vec3f(1.04,1.0,.96)*(.92+.20*grain)*mix(1.0,.85+.3*variant,.6);
  let bare=mix(gray,gray*vec3f(.38,.38,.40),.55*speck);
  var albedo=mix(bare,color,lichenScan*keep);
  // Worn convex edges are paler and smoother; recesses hold dark grime.
  let wear=smoothstep(.15,.6,convex+.25*(fine-.5));
  albedo=mix(albedo,bare*1.22,.5*wear*(1.0-.6*lichenScan*keep));
  albedo*=mix(1.0,.55,smoothstep(.15,.65,1.0-cavity)*.6);
  var normal=normalize(mix(g,tri.normal,.4));
  var rough=clamp(.78+.12*lichenScan*keep-.14*wear,.45,.97);
  var ao=mix(.55,1.0,tri.ao)*mix(.6,1.0,cavity);
  // Crustose lichen rosettes: round, lobed thalli of pale mint-grey,
  // yellow-green map lichen and dark brown species on exposed faces.
  let rq=i.world*16.0+vec3f(variant*13.0);
  let rc=floor(rq);
  var nearest=9.0; var kind=0.0;
  for(var dz=-1;dz<=1;dz++){for(var dy=-1;dy<=1;dy++){for(var dx=-1;dx<=1;dx++){
    let cell=rc+vec3f(f32(dx),f32(dy),f32(dz));
    let h=fract(sin(vec3f(dot(cell,vec3f(127.1,311.7,74.7)),dot(cell,vec3f(269.5,183.3,246.1)),dot(cell,vec3f(113.5,271.9,124.6))))*43758.5453);
    let d=length(rq-(cell+h))/(.18+.42*h.x)+select(0.0,9.0,h.z<.45);
    if(d<nearest){nearest=d;kind=h.y;}
  }}}
  let lobed=nearest+.18*(fine-.5);
  let rosette=(1.0-smoothstep(.72,.80,lobed))*smoothstep(-.2,.4,up+.3*field)*(1.0-.7*mossy);
  let ring=smoothstep(.55,.72,lobed)*rosette;
  let lichenColor=select(select(vec3f(.27,.30,.26),vec3f(.27,.29,.12),kind>.6),vec3f(.06,.05,.04),kind>.85)*(.85+.3*fine);
  albedo=mix(albedo,mix(lichenColor,lichenColor*.7,ring),rosette*.75);
  rough=mix(rough,.9,rosette);
  // Soil and damp contact band at the foot: no hard line into the floor.
  let band=1.0-smoothstep(.0,.11+.07*field,clearance);
  let damp=1.0-smoothstep(.0,.28+.12*fine,clearance);
  let soil=vec3f(.050,.036,.024)*(.8+.4*fine);
  albedo=mix(albedo,albedo*vec3f(.60,.57,.52),damp*.7);
  albedo=mix(albedo,soil,band*smoothstep(.25,.75,fine*.6+.6*(1.0-up)*.5+band*.3));
  ao*=mix(.55,1.0,smoothstep(.0,.20,clearance));
  // Moss: thick on gently sloping upper faces and in the damp, shaded foot.
  let mossTop=smoothstep(.62,.92,up+.42*(field-.5)+.18*(fine-.5))*mossy*1.15;
  let mossFoot=(1.0-smoothstep(.04,.30+.25*field,clearance))*smoothstep(.45,.75,field+.3*fine)*(.4+.6*mossy);
  let mossAmount=clamp(max(mossTop,mossFoot),0.0,1.0);
  var mossCover=mossAmount;
  if(i.prop.w>16.0){mossCover*=smoothstep(.06,.18,i.prop.w-32.0+.04*(field-.5));}
  if(mossCover>.003) {
    let m=propMossSample(i.world+vec3f(variant*3.0,0,variant*5.0),g);
    let edge=smoothstep(.0,.35,mossCover+.35*(m.height-.5));
    let cover=clamp(edge,0.0,1.0);
    albedo=mix(albedo,m.color,cover);
    normal=normalize(mix(normal,m.normal,cover));
    rough=mix(rough,.92,cover);
    ao=mix(ao,ao*mix(.7,1.0,m.ao),cover);
  }
  if(i.prop.w>16.0){
    // Wet granite below a narrow capillary fringe, dark feldspar and an
    // olive periphyton film where the lit upper face sits under water.
    let dy=i.prop.w-32.0;
    let wet=1.0-smoothstep(.012,.065+.035*field,dy);
    let skin=wet*smoothstep(-.30,-.03,up)*(.22+.58*field);
    let granite=mix(bare*.57,vec3f(.041,.045,.023)*(.7+.6*fine),skin);
    albedo=mix(albedo,granite,wet*.90);
    rough=mix(rough,.29+.17*fine,wet);
  }
  return Surface(albedo,normal,rough,ao,0,1,1);
}

// Downed spruce stems reuse the bark, collar and fracture materials of the
// standing tree. Decay removes bark in fibre-aligned sheets, weathers the
// exposed sapwood silver-grey, brown-rots older wood, grows lichen on the
// upper bark and moss over the top, and stains the underside near the duff.
fn deadwoodSurface(i:Varying,uv:vec2f)->Surface {
  let layer=i32(textureNumLayers(contactColor))-1;
  let dx=dpdx(uv); let dy=dpdy(uv);
  let sample=textureSampleGrad(contactColor,leafSampler,uv,layer,dx,dy);
  let props=textureSampleGrad(contactDetails,leafSampler,uv,layer,dx,dy);
  let n=normalize(i.normal);
  let basis=surfaceFrame(n,dpdx(i.world),dpdy(i.world),dx,dy);
  let xy=props.rg*2.0-1.0;
  let measured=normalize(basis*vec3f(xy,sqrt(max(.015,1.0-dot(xy,xy)))));
  let age=f32(u32(i.prop.y+.5)&7u);
  let fresh=1.0-smoothstep(1.0,3.0,age);
  let rot=smoothstep(3.0,5.0,age);
  let pigment=sample.rgb*mix(vec3f(.88,.85,.82),vec3f(1.13,1.04,.89),fresh)
             *mix(vec3f(1),vec3f(.68,.53,.42),rot);
  return Surface(pigment,measured,sample.a,props.b,0,1,1);
}
fn propWood(i:Varying,s:Surface)->Surface {
  let g=normalize(i.normal);
  let code=u32(i.prop.y+.5);
  let decay=f32(code&7u);
  let variant=i.prop.z;
  let clearance=i.prop.x;
  let p=i.woodLocal.xyz+vec3f(variant*31.0,variant*7.0,variant*17.0);
  let up=g.y;
  let sheet=surfaceFilteredNoise(p*vec3f(.55,2.6,2.6)+vec3f(1.7,4.3,2.9));
  let ragged=surfaceFilteredNoise(p*vec3f(4.0,19.0,19.0));
  let fine=surfaceFilteredNoise(p*vec3f(30.0,70.0,70.0));
  var out=s;
  let scanEnd=i.mat==15u && i.uv.x>=${SCAN_U}.0;
  if(i.mat==15u && !scanEnd) {
    // Exposed fracture wood greys with weathering and browns with rot.
    let grey=vec3f(dot(out.albedo,vec3f(.3,.5,.2)))*vec3f(1.05,1.0,.92);
    out.albedo=mix(out.albedo,grey,smoothstep(1.5,3.0,decay)*.8);
    out.albedo=mix(out.albedo,out.albedo*vec3f(.75,.52,.36),smoothstep(3.5,4.8,decay));
  }
  // Value noise is concentrated near its mean. Threshold its distribution
  // so a loosening stem actually exposes intermittent longitudinal sheets.
  var threshold=array<f32,8>(1.0,1.0,.65,.49,.34,0.0,0.0,0.0);
  let peelField=sheet*.82+ragged*.18;
  let cut=threshold[u32(decay)];
  let bark=i.mat==0u || i.mat==1u || (i.mat>=6u && i.mat<=9u);
  var bare=1.0;
  if(bark) {
    bare=select(smoothstep(cut-.026,cut+.026,peelField),0.0,decay<1.5);
    // Wet fissures in retained cork darken under the loosening outer scales.
    out.albedo*=mix(1.0,.57+.30*sheet,smoothstep(1.0,2.0,decay)*(1.0-bare));
  }
  if(bare>.002 && bark) {
    let woodUV=vec2f(i.uv.x,i.uv.y*.39);
    let strip=woodTissueMap(woodUV,dpdx(woodUV),dpdy(woodUV),false);
    let rays=clamp(dot(strip.rgb,vec3f(.2126,.7152,.0722))/.26,.45,1.7);
    let weathered=mix(vec3f(.24,.167,.098),vec3f(.22,.19,.16),smoothstep(.3,.9,up))*rays;
    let rot=vec3f(.17,.090,.045)*(.7+.6*strip.a);
    var woodColor=mix(mix(strip.rgb*vec3f(.95,.85,.72),weathered,smoothstep(1.5,3.0,decay)),rot,smoothstep(3.5,4.8,decay)*(.5+.5*sheet));
    if(i.prop.w>16.0 && decay>=4.0){
      // Soft sapwood washes out between tougher fibres. Longitudinal
      // scaling preserves the grain direction around bends and collars.
      let torn=surfaceFilteredNoise(p*vec3f(1.3,36.0,36.0));
      let groove=smoothstep(.55,.78,torn)*smoothstep(.31,.58,.67*ragged+.33*sheet);
      let silver=mix(vec3f(.134,.115,.092),vec3f(.115,.116,.103),up*.34+.44);
      let soaked=vec3f(.075,.051,.030)*(.56+.81*rays);
      woodColor=mix(soaked,silver*(.31+.93*rays),smoothstep(.35,.68,sheet+.15*(ragged-.5)));
      woodColor*=1.0-.52*groove;
    }
    let fibre=propBump(i.world,g,.0016*strip.a*(1.0+decay*.4)+.004*smoothstep(3.5,5.0,decay)*ragged);
    // The torn bark rim stays dark and raised along the boundary.
    let rim=smoothstep(.0,.5,bare)*(1.0-smoothstep(.5,1.0,bare));
    out.albedo=mix(out.albedo,woodColor,bare)*(1.0-.45*rim);
    out.normal=propBump(i.world,normalize(mix(out.normal,fibre,bare)),-.004*bare);
    out.rough=mix(out.rough,.82+.12*strip.a,bare);
    out.ao=mix(out.ao,.84+.16*strip.a,bare);
    out.reliefSun=mix(out.reliefSun,1.0,bare);
  }
  var exposed=select(0.0,1.0,scanEnd);
  if(i.mat==0u && i.otherChart.z>.001) {
    exposed=min(1.0,i.otherChart.z);
    let wood=deadwoodSurface(i,i.otherChart.xy/exposed);
    out.albedo=mix(out.albedo,wood.albedo,exposed);
    out.normal=normalize(mix(out.normal,wood.normal,exposed));
    out.rough=mix(out.rough,wood.rough,exposed);
    out.ao=mix(out.ao,wood.ao,exposed);
    out.reliefSun=mix(out.reliefSun,1.0,exposed);
    bare=max(bare,exposed);
  }
  // Lichen on bark: crustose and pale foliose patches on the lit upper side.
  let lichen=smoothstep(.62,.80,surfaceFilteredNoise(p*vec3f(6.0,8.0,8.0))*.7+fine*.3)
            *smoothstep(-.4,.5,up)*select(.25,.5,decay>=2.0)*(1.0-bare*.6);
  out.albedo=mix(out.albedo,vec3f(.20,.22,.17)*(.8+.4*fine),lichen*.8);
  // Moss arrives as scattered cushions on the upper side (class 2), joins
  // into patches over the top (3), mantles the top and flanks (4) and
  // covers all but the underside of a sunken remnant (5).
  var thrTable=array<f32,8>(9.0,9.0,.98,.74,.50,.20,.20,.20);
  let thr=thrTable[u32(decay)];
  let spread=surfaceFilteredNoise(p*vec3f(.6,1.0,1.0)+vec3f(5.1,2.2,7.3));
  let cushion=surfaceFilteredNoise(p*vec3f(3.4,4.6,4.6)+vec3f(1.3,8.2,3.1));
  let field=.40*spread+.32*cushion+.58*smoothstep(-.2,.95,up)-.3*(1.0-smoothstep(-.7,-.1,up));
  var mossAmount=smoothstep(thr-.06,thr+.10,field)
      +(1.0-smoothstep(.02,.14,clearance))*smoothstep(.55,.8,cushion*.6+spread*.4)*step(2.5,decay);
  mossAmount*=1.0-.83*exposed;
  if(i.prop.w>16.0) {
    // Seasonal immersion scours the sides. Moss persists on patches of the
    // dorsal ridge while wet, weathered fibres remain visible down the stem.
    let dry=smoothstep(.08,.30,i.prop.w-32.0+.06*(spread-.5));
    let dorsal=smoothstep(.27,.79,up+.37*(cushion-.5));
    mossAmount*=dry*dorsal*smoothstep(.44,.72,spread*.62+cushion*.38);
  }
  if(mossAmount>.003) {
    let m=propMoss(i.world,g,variant);
    let cover=clamp(smoothstep(.0,.7,mossAmount+.4*(m.height-.5)),0.0,1.0);
    // Shoot tips catch light; the gaps between shoots stay dark.
    out.albedo=mix(out.albedo,m.color,cover);
    out.normal=normalize(mix(out.normal,m.normal,cover));
    out.rough=mix(out.rough,.93,cover);
    out.ao=mix(out.ao,out.ao*mix(.72,1.0,m.ao),cover);
    out.reliefSun=mix(out.reliefSun,1.0,cover);
  }
  // Damp underside and soil contact.
  let damp=1.0-smoothstep(.0,.20+.08*sheet,clearance);
  out.albedo=mix(out.albedo,out.albedo*vec3f(.55,.50,.45),damp*.75);
  let band=1.0-smoothstep(.0,.05+.05*ragged,clearance);
  out.albedo=mix(out.albedo,vec3f(.045,.033,.022)*(.8+.4*fine),band*.85);
  out.ao*=mix(.5,1.0,smoothstep(.0,.15,clearance))*mix(1.0,.82,smoothstep(.0,-.7,up));
  if(i.prop.w>16.0){
    let wet=1.0-smoothstep(.008,.066+.024*sheet,i.prop.w-32.0);
    out.albedo*=mix(vec3f(1.0),vec3f(.60,.62,.56),wet);
    out.rough=mix(out.rough,.34+.14*fine,wet);
  }
  return out;
}
`;
