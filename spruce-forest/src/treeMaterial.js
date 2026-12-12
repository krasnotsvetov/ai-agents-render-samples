// A branch union has two UV charts. Each remains well-conditioned as bark
// changes growth direction over the fillet. The standard mesh layout carries
// these extra attributes only on the small fraction of triangles in a collar.
const tintMax = kind => kind === 0 ? 1.65 : 0.35;
const quantize = (value, range, levels) => Math.round(Math.max(0, Math.min(1, value / range)) * levels);
export const collarWeight = encodedMaterial => ((Math.round(encodedMaterial) >>> 4) & 15) / 15;
export const materialKind = encodedMaterial => Math.round(encodedMaterial) & 15;

export function collarAttributes(parentKind,childKind,parentTint,childTint,parentUv,childUv,weight) {
  const parentRange=tintMax(parentKind), childRange=tintMax(childKind);
  const primary=(quantize(parentTint[0],parentRange,255)<<16) |
                (quantize(parentTint[1],parentRange,255)<<8) |
                 quantize(parentTint[2],parentRange,255);
  const secondary=(quantize(childTint[0],childRange,31)<<11) |
                  (quantize(childTint[1],childRange,63)<<5) |
                   quantize(childTint[2],childRange,31);
  const material=(secondary<<8) | (quantize(weight,1,15)<<4) | (6+2*parentKind+childKind);
  return {uv:parentUv,color:[childUv[0],childUv[1],primary],material};
}

export function readCollar(vertices,offset) {
  const packed=Math.round(vertices[offset+11]), type=materialKind(packed)-6;
  const parentKind=type>>1, childKind=type&1;
  const primary=Math.round(vertices[offset+10]), secondary=packed>>>8;
  const pr=tintMax(parentKind), sr=tintMax(childKind);
  return {
    parentKind,childKind,weight:collarWeight(packed),
    parentUv:[vertices[offset+6],vertices[offset+7]],
    childUv:[vertices[offset+8],vertices[offset+9]],
    parentTint:[((primary>>>16)&255)*pr/255,((primary>>>8)&255)*pr/255,(primary&255)*pr/255],
    childTint:[((secondary>>>11)&31)*sr/31,((secondary>>>5)&63)*sr/63,(secondary&31)*sr/31],
  };
}

// For a subdivided edge, the packed tint is decoded before interpolating. The
// caller interpolates position/normal, then uses this for slots 6 through 11.
export function interpolateCollar(a,b,t,out,offset=0) {
  const blend=(v,w)=>v.map((x,i)=>x+(w[i]-x)*t);
  const c=collarAttributes(a.parentKind,a.childKind,
    blend(a.parentTint,b.parentTint),blend(a.childTint,b.childTint),
    blend(a.parentUv,b.parentUv),blend(a.childUv,b.childUv),
    a.weight+(b.weight-a.weight)*t);
  out[offset+6]=c.uv[0]; out[offset+7]=c.uv[1];
  out[offset+8]=c.color[0]; out[offset+9]=c.color[1]; out[offset+10]=c.color[2];
  out[offset+11]=c.material;
}

export const decodeTreeCollarWGSL = /* wgsl */ `
fn decodeTreeCollar(i: Input, o: ptr<function,Varying>, instanceTint: vec3f) {
  let bits=u32(round(i.mat));
  let kinds=((*o).mat-6u);
  let pr=select(1.65,0.35,(kinds>>1u)==1u);
  let sr=select(1.65,0.35,(kinds&1u)==1u);
  let p=u32(round(i.color.b));
  let q=bits>>8u;
  (*o).rgb=vec3f(f32((p>>16u)&255u),f32((p>>8u)&255u),f32(p&255u))*(pr/255.0)*instanceTint;
  (*o).otherTint=vec3f(f32((q>>11u)&31u)/31.0,f32((q>>5u)&63u)/63.0,f32(q&31u)/31.0)*sr*instanceTint;
  (*o).otherChart=vec3f(i.color.rg,f32((bits>>4u)&15u)/15.0);
}
`;

// Peak-to-valley displacement of a full-size bark tile on a mature bole.
// Shared by the worker mesh, the parallax ray and the short direct-light ray.
export const BARK_DEPTH_METERS = 0.0135;
export const BARK_REPEAT_METERS = 0.56;
export const JUVENILE_PITCH = 0.045;
export const MATURE_PITCH = 0.49;

export const treeBarkWGSL = /* wgsl */ `
// Each half is padded on all four sides with a periodic copy of its edge.
fn woodTissueMap(uv:vec2f,dx:vec2f,dy:vec2f,endGrain:bool)->vec4f {
  let atlasSize=vec2f(textureDimensions(exposedWood));
  let span=vec2f(496.0)/atlasSize;
  let origin=vec2f(8.0+select(0.0,512.0,endGrain),8.0)/atlasSize;
  return textureSampleGrad(exposedWood,tileSampler,origin+select(fract(uv),clamp(uv,vec2f(0),vec2f(1)),endGrain)*span,dx*span,dy*span);
}

fn barkParallax(uv:vec2f,dx:vec2f,dy:vec2f,ray:vec2f,datum:f32)->vec2f {
  let start=uv+(1.0-datum)*ray;
  var prev=1.0-textureSampleGrad(properties,tileSampler,start,0,dx,dy).b;
  for(var k=1;k<=8;k++) {
    let z=f32(k)*.125;
    let at=start-z*ray;
    let gap=1.0-textureSampleGrad(properties,tileSampler,at,0,dx,dy).b-z;
    if(gap<=0.0) {
      return at+.125*ray*(1.0-prev/max(.00001,prev-gap));
    }
    prev=gap;
  }
  return start-ray;
}

// A magnified flake rim can cover dozens of pixels between two layers of
// the ordinary ray. Find the first bracket, then resolve the crossing within it.
fn magnifiedBarkHit(uv:vec2f,dx:vec2f,dy:vec2f,ray:vec2f,datum:f32)->vec2f {
  let start=uv+(1.0-datum)*ray;
  let layers=clamp(ceil(length(ray)*2048.0*.5),12.0,40.0);
  let stride=1.0/layers;
  var above=1.0-textureSampleGrad(properties,tileSampler,start,0,dx,dy).b;
  for(var k=1.0;k<=layers;k+=1.0) {
    var hi=k*stride;
    var below=1.0-textureSampleGrad(properties,tileSampler,start-hi*ray,0,dx,dy).b-hi;
    if(below<=0.0) {
      var lo=hi-stride;
      for(var j=0;j<2;j++) {
        let mid=(lo+hi)*.5;
        let gap=1.0-textureSampleGrad(properties,tileSampler,start-mid*ray,0,dx,dy).b-mid;
        if(gap>0.0){lo=mid;above=gap;}else{hi=mid;below=gap;}
      }
      return start-mix(lo,hi,above/max(.000001,above-below))*ray;
    }
    above=below;
  }
  return start-ray;
}

// Solve the mapping from a physical step in the surface tangent plane to UV.
// The full Jacobian preserves shear across a collar and the cylindrical seam.
fn barkChartStep(dir:vec3f,gx:vec3f,gy:vec3f,dx:vec2f,dy:vec2f)->vec2f {
  return dx*dot(dir,gx)+dy*dot(dir,gy);
}

// A shed lateral bud leaves a dark leaf trace inside a raised cork rim.
// Its lip runs obliquely to the axis, then disappears as the periderm ages.
fn budScar(uv:vec2f,dx:vec2f,dy:vec2f)->vec3f {
  let blur=1.0-smoothstep(.02,.075,max(length(dx),length(dy)));
  if(blur==0.0){return vec3f(0);}
  let index=floor(uv.y*3.3);
  let seed=surfaceHash(vec3f(index,16.3,25.9));
  let theta=fract(uv.x-fract(index*.381966+seed*.61)+.5)-.5;
  let v=fract(uv.y*3.3)-(.32+.36*fract(17.31*seed));
  let thick=.73+.52*fract(237.5*seed);
  let p=vec2f(theta*12.7,(v+theta*(.7+seed)) * 4.9)/thick;
  let r=length(p*vec2f(1.0+.15*p.y,1.0));
  let lip=(1.0-smoothstep(.13,.41,abs(r-.76)))*(.73+.27*clamp(p.y,-1.0,1.0));
  let center=(1.0-smoothstep(.25,.62,r))*(.8+.2*p.y);
  return vec3f(lip,center,(.2+.65*seed)*blur);
}

// Fine pigment and slope from registered spruce photographs. The top and both
// side projections share the same ray hit in the measured bark height field.
fn barkMicroSample(uv:vec2f)->vec3f {
  let m=textureSampleGrad(microBark,tileSampler,uv,dpdx(uv),dpdy(uv)).rgb;
  return (m*255.0-128.0)*(vec3f(.55,.9,.9)/127.0);
}

fn barkSurface(world:vec3f,wood:vec4f,chart:vec2f,dx:vec2f,dy:vec2f,
               basis:mat3x3f,tint:vec3f,twig:bool)->Surface {
  let n=basis[2];
  let px=dpdx(world);let py=dpdy(world);
  let cx=cross(py,n);let cy=cross(n,px);
  let det=dot(px,cx);
  let signedArea=select(-1.0,1.0,det>=0.0)*max(1e-14,abs(det));
  let gx=cx/signedArea;let gy=cy/signedArea;
  let localArea=length(cross(dpdx(wood.xyz),dpdy(wood.xyz)));
  let chartArea=abs(dx.x*dy.y-dx.y*dy.x);
  let pitch=sqrt(clamp(localArea/max(chartArea,1e-14),.000025,4.0));
  let scale=sqrt(clamp(length(cross(px,py))/max(localArea,1e-14),.08,9.0));
  let strength=clamp((pitch-${JUVENILE_PITCH})/(${MATURE_PITCH}-${JUVENILE_PITCH}),0.0,1.0);
  let depthM=${BARK_DEPTH_METERS}*strength;
  let eye=frame.eyeTime.xyz-world;
  let view=normalize(eye);
  let nearDetail=1.0-smoothstep(2.5,5.5,length(eye));
  let footprint=min(length(dx),length(dy))*2048.0;
  let closeWeight=(1.0-smoothstep(.14,.28,length(eye)))*(1.0-smoothstep(.85,1.65,footprint));
  var uv=chart;
  let vz=dot(view,n);
  if(!twig && nearDetail*strength>.003 && vz>.035) {
    let mean=textureSampleLevel(properties,tileSampler,vec2f(.5),0,11.0).b;
    let datum=clamp(mean+wood.w/max(.0001,depthM),0.0,1.0);
    let step=barkChartStep(view,gx,gy,dx,dy)*depthM*scale;
    let ray=step*(nearDetail*smoothstep(.035,.22,vz)/max(.23,vz));
    let travel=ray*min(1.0,.07/max(1e-7,length(ray)));
    if(closeWeight<1.0) { uv=barkParallax(chart,dx,dy,travel,datum); }
    if(closeWeight>0.0) { uv=mix(uv,magnifiedBarkHit(chart,dx,dy,travel,datum),closeWeight); }
  }
  let bark=textureSampleGrad(albedos,tileSampler,uv,0,dx,dy).rgb;
  let props=textureSampleGrad(properties,tileSampler,uv,0,dx,dy);
  let texNormal=textureSampleGrad(normals,tileSampler,uv,0,dx,dy).rgb*2.0-1.0;
  let mature=smoothstep(.055,.34,pitch);
  // Decode the scan's measured gradients and map them through the same
  // Jacobian used for ray travel. Compressed or sheared charts have a
  // different slope in metres along each tangent.
  let signedSlope=texNormal.xy/max(.14,texNormal.z)*(${BARK_REPEAT_METERS}/${BARK_DEPTH_METERS});
  let mapped=(gx*dot(signedSlope,dx)+gy*dot(signedSlope,dy))*
      (scale*max(depthM,.003*pitch));
  let normal=normalize(n+mapped*min(1.0,2.4/max(.001,length(mapped))));
  let rough=clamp(props.g,.38,.98);
  let ao=mix(.54,1.0,props.r);
  let intensity=dot(bark,vec3f(.21,.72,.07));
  if(twig) {
    // Smooth cinnamon live shoots and silvered dead shoots have fine,
    // interrupted longitudinal fibres. The source chart wraps continuously.
    let a=6.2831853*chart.x;
    let shaft=vec2f(cos(a),sin(a));
    let fibres=surfaceFilteredNoise(vec3f(shaft*20.0,chart.y*3.1));
    let patches=surfaceFilteredNoise(vec3f(shaft*3.1,chart.y*2.7));
    let silver=smoothstep(.64,.84,tint.g/max(.001,tint.r));
    let checks=smoothstep(.64,.84,fibres)*smoothstep(.30,.66,patches);
    let papilla=smoothstep(.71,.81,surfaceFilteredNoise(vec3f(shaft*15.0,chart.y*47.0)));
    let dry=mix(tint,tint*.45+vec3f(.105,.099,.085),silver*(.32+.54*patches));
    let juvenile=dry*(.34+3.46*intensity+.42*fibres-.37*checks)+papilla*vec3f(.041,.032,.018);
    let age=smoothstep(.025,.143,pitch);
    // Material 1 also covers intermediate boughs several centimetres thick.
    // These have thin, broken scales. A dead one loses slivers of cork in
    // strips parallel to the fibres, revealing pale sapwood underneath.
    let cork=bark*mix(vec3f(1.12,.84,.69),vec3f(1.13,1.11,1.02),silver);
    let mark=budScar(chart,dx,dy);
    let scar=mark.z*(1.0-.33*age);
    // Flat fragments break through the intact russet skin preferentially at
    // lifted scale edges. Keep the pigment of the intervening live tissue.
    let flake=smoothstep(.48,.70,.42*patches+.41*props.b+.17*props.r);
    let retained=(1.0-silver)*smoothstep(.014,.047,pitch);
    let field=age*.78+retained*(flake-.39)*.43;
    let thinScale=normalize(basis*vec3f(texNormal.xy*(.12+.66*age+retained*.34*flake),max(.4,texNormal.z)));
    var skin=mix(juvenile,cork,clamp(field,0.0,.90));
    // Cork darkens in the fissure and warms in the exposed margin without
    // taking the silver-gray response of a stripped, dead shaft.
    skin*=mix(vec3f(1),vec3f(1.02,1.08,.91)*(.91+.21*flake),retained);
    var detail=thinScale;
    let peeling=silver*(.21+.79*smoothstep(.43,.69,.56*patches+.44*fibres));
    if(peeling>.005) {
      let woodUV=vec2f(chart.x,chart.y*.39);
      let strip=woodTissueMap(woodUV,dx*vec2f(1,.39),dy*vec2f(1,.39),false);
      let exposed=vec3f(.73,.65,.56)*strip.rgb*(.82+.28*patches);
      skin=mix(skin,exposed,peeling*.92);
      let fibreHeight=.0012*strip.a*smoothstep(.018,.11,pitch);
      let fibreslope=gx*dpdx(fibreHeight)+gy*dpdy(fibreHeight);
      let normalWood=normalize(n-fibreslope*min(1.0,1.15/max(.001,length(fibreslope))));
      detail=normalize(mix(detail,normalWood,peeling));
    }
    skin=skin*(1.0+scar*(.32*mark.x-.72*mark.y));
    let relief=scar*(.0011*mark.x-.00065*mark.y)*smoothstep(.015,.14,pitch);
    let scarSlope=gx*dpdx(relief)+gy*dpdy(relief);
    detail=normalize(detail-scarSlope*min(1.0,.62/max(.001,length(scarSlope))));
    return Surface(skin,detail,clamp(.65+.16*silver+.09*checks-.08*papilla,.5,.94),mix(.91,1.0,props.r),0,1,1);
  }
  var sun=1.0;
  let l=frame.sun.xyz;let lz=dot(l,n);
  if(nearDetail*strength>.015 && lz>.035 && lz<.93) {
    let step=barkChartStep(l,gx,gy,dx,dy)*(scale*depthM/max(.14,lz));
    var blocker=0.0;
    for(var k=1;k<=4;k++) {
      let dz=f32(k*k)*.043;
      let h=textureSampleGrad(properties,tileSampler,uv+step*dz,0,dx,dy).b;
      blocker=max(blocker,(h-props.b-dz)/dz);
    }
    if(closeWeight>0.0) {
      // Preserve the long taps and test the shadow immediately under a lip.
      var nearBlocker=blocker;
      for(var k=1;k<=12;k++) {
        let dz=f32(k*k)/160.0;
        let h=textureSampleGrad(properties,tileSampler,uv+step*dz,0,dx,dy).b;
        nearBlocker=max(nearBlocker,(h-props.b-dz)/dz);
      }
      blocker=mix(blocker,nearBlocker,closeWeight);
    }
    sun=1.0-.78*nearDetail*smoothstep(.12,.95,blocker);
  }
  let youthful=vec3f(.138,.083,.056)*(.33+4.8*intensity);
  var color=mix(youthful,bark,.32+.68*mature)*tint;
  var detailNormal=normal;
  if(closeWeight>0.0 && mature>0.0) {
    // All axes are in metres of the authored 0.56 m material. Project the
    // side faces against measured elevation to retain grain along flake lips.
    // Nine complete samples of the 61.44 mm scan per bark repeat also
    // close at the integer wrap on cylindrical shafts (62.22 mm on the bole).
    let p=vec3f(uv*9.0,(props.b-.5)*(.0135*9.0/.56));
    let powers=texNormal*texNormal;
    let weights=powers*powers;
    let w=weights/max(.0001,weights.x+weights.y+weights.z);
    let front=barkMicroSample(p.xy);
    let side=barkMicroSample(p.zy+vec2f(.37,.14));
    let end=barkMicroSample(p.xz+vec2f(.73,.41));
    let amount=closeWeight*mature;
    color*=exp(amount*dot(vec3f(side.r,end.r,front.r),w));
    let grad=basis*(w.z*vec3f(front.gb,0)+w.x*vec3f(0,side.b,side.g)+w.y*vec3f(end.g,0,end.b));
    detailNormal=normalize(normal-amount*(grad-normal*dot(normal,grad)));
  }
  return Surface(color,detailNormal,mix(.68,rough,mature),mix(.95,ao,mature),0,1,sun);
}

// Colonies grow in object space and continue across the branch and trunk UV
// charts. Both coverage and millimetre-scale relief follow the same lobes.
fn barkColonies(s:Surface,p:vec3f,world:vec3f,n:vec3f,coverage:f32)->Surface {
  if(coverage<=0.0 || p.y>16.8) {return s;}
  let colonyField=surfaceFilteredNoise(p*vec3f(2.8,1.8,2.8)+vec3f(9.7,1.4,6.1));
  let grain=surfaceFilteredNoise(p*37.0);
  let grainFine=surfaceFilteredNoise(p*173.0+vec3f(2.9,8.4,1.7));
  let heightMask=1.0-smoothstep(10.0,16.8,p.y);
  let barkValue=dot(s.albedo,vec3f(.2126,.7152,.0722));
  let flake=smoothstep(.035,.16,barkValue);
  let substrate=.39*colonyField+.39*grain+.22*grainFine;
  let dust=smoothstep(.63,.74,substrate+.036*flake)*heightMask*coverage;
  let lobes=smoothstep(.28,.65,grain+.39*(grainFine-.5));
  let lichen=dust*(.18+.82*lobes)*(.46+.54*flake);
  let pale=vec3f(.162,.181,.137)*(.66+.39*grainFine+.18*flake);
  var color=mix(s.albedo,pale,.82*lichen);

  var moss=0.0;
  var tuft=.5;
  if(p.y<1.7) {
    let damp=1.0-smoothstep(.08,1.70,p.y);
    let wetAspect=dot(n,vec3f(-.66,.47,.59));
    let fingers=surfaceFilteredNoise(p*vec3f(14.5,5.7,14.5)+vec3f(2.1,8.3,1.2));
    let growth=.47*colonyField+.26*fingers+.17*grain+.10*grainFine+.13*damp+.06*wetAspect;
    let barkFace=smoothstep(.027,.14,barkValue);
    moss=coverage*damp*smoothstep(.64,.79,growth+.05*(grainFine-.5))*(.48+.52*barkFace);
    let tuftCoord=p*vec3f(340.0,230.0,340.0);
    let tuftFootprint=surfaceFootprint(tuftCoord);
    if(moss>0.0) {
      tuft=filteredValueNoise(tuftCoord,tuftFootprint);
      let mossColor=mix(vec3f(.032,.045,.013),vec3f(.102,.130,.036),grainFine)*(.64+.62*tuft);
      color=mix(color,mossColor,.91*moss);
    }
  }
  let height=.00115*lichen*(.3+.7*lobes)+moss*(.0038+.0016*grainFine+.00055*tuft);
  let rx=cross(dpdy(world),n);let ry=cross(n,dpdx(world));
  let det=dot(dpdx(world),rx);
  let grad=(dpdx(height)*rx+dpdy(height)*ry)/(select(-1.0,1.0,det>=0.0)*max(1e-14,abs(det)));
  let normal=normalize(mix(s.normal,n,.51*moss+.24*lichen)-grad*min(1.0,.51/max(.001,length(grad))));
  return Surface(color,normal,mix(s.rough,.94,max(lichen,moss)),mix(s.ao,.90,.48*moss),0,1,s.reliefSun);
}
`;
