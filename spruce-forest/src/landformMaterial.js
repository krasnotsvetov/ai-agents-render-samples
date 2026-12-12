// Landform ground material (t69). The shared surface contributors carve the
// mesh; this bakes, per world, the original (pre-cut) macro ground height and
// four masks into a small grid that the ground shader reads at each fragment:
//   x: wall exposure from cut or fitted bank, y: damp floor / seep, z: rim shoulder,
//   w: local landform depth / 4 m.
// Fragment depth below the original surface (origin - world.y) places the
// soil horizons exactly, so the exposed podzol profile (dark humus and root
// mat, bleached eluvial sand, rusty illuvial band, pale sand/till with stones)
// follows the real ground line along every wall, not a painted ring.
// A fitted bank can supply the intact turf elevation on a raised face.
// An optional byte per cell identifies organic soil for the same wall projector.
// No contributors: no grid, the shader branch is never taken.

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Survey the leading edge of each folded section on the finished triangles.
// The organic skin follows the dropped brow at a slip. Interpolate the same
// datum into the apron, where an XZ column through that brow no longer exists.
function surveyBrow(chart, terrain) {
  const [nx,nz]=chart.outward;
  const count=Math.ceil(chart.length/.23);
  const rows=[];
  for(let i=0;i<=count;i++) {
    const along=chart.length*(i/count-.5);
    const x=chart.toe[0]-nz*along, z=chart.toe[1]+nx*along;
    const bed=terrain.groundHeight(x,z);
    const back=terrain.groundHeight(x-nx*chart.width,z-nz*chart.width);
    let brow=back, last=bed, roofWidth=0, foundBrow=false;
    const step=chart.width/48;
    for(let j=1;j<=48;j++) {
      const top=terrain.groundHeight(x-nx*j*step,z-nz*j*step);
      if(terrain.collision.surfacesAt(x-nx*j*step,z-nz*j*step).some(h=>h.normal[1]<0)) roofWidth+=step;
      if(!foundBrow && top-last>Math.max(.20,.17*(back-bed)) && top>bed+.38*(back-bed)) {
        brow=terrain.groundHeight(x-nx*(j+1)*step,z-nz*(j+1)*step);
        foundBrow=true;
      }
      last=top;
    }
    rows.push([bed,brow,1-smooth(.09,.70,roofWidth/chart.projection)]);
  }
  return (x,z)=>{
    const dx=x-chart.toe[0], dz=z-chart.toe[1];
    const along=-nz*dx+nx*dz, r=-(dx*nx+dz*nz)/chart.width;
    const k=clamp((along/chart.length+.5)*count,0,count);
    const i=Math.min(count-1,Math.floor(k)), t=k-i;
    const bed=rows[i][0]+t*(rows[i+1][0]-rows[i][0]);
    const brow=rows[i][1]+t*(rows[i+1][1]-rows[i][1]);
    const weight=smooth(0,.15,r)*smooth(1,.89,r)*smooth(1,.79,Math.abs(2*along/chart.length));
    const failure=rows[i][2]+t*(rows[i+1][2]-rows[i][2]);
    return {bed,brow,weight,failure};
  };
}

export function bakeLandformField(terrain, {step = 0.25, maxCells = 1100} = {}) {
  const edits = terrain?.surfaceEdits;
  if (!edits?.list.some(c => c.materialAt)) return null;
  const charts=edits.list.flatMap(c=>c.undercuts??[]).filter(c=>c.projection>0);
  const brows=new Map(charts.filter(c=>c.eroded).map(c=>[c,surveyBrow(c,terrain)]));
  const b = edits.bounds, half = terrain.half;
  const minX = Math.max(-half, b.minX), maxX = Math.min(half, b.maxX);
  const minZ = Math.max(-half, b.minZ), maxZ = Math.min(half, b.maxZ);
  if (!(maxX > minX && maxZ > minZ)) return null;
  const s = Math.max(step, (maxX - minX) / maxCells, (maxZ - minZ) / maxCells);
  const nx = Math.ceil((maxX - minX) / s) + 2, nz = Math.ceil((maxZ - minZ) / s) + 2;
  const words = new Uint32Array(2 * nx * nz);
  const f32 = new Float32Array(words.buffer);
  let peatWords = null;
  const materials = edits.list.filter(c => c.materialAt);
  const hasCuts = materials.some(c => c.kind === 'landform');
  // Pure-cut sites use a uniform flag. Only mixed sites need a membership
  // byte so beach and peat can keep their existing material between cuts.
  const bare = hasCuts ? new Uint8Array(nx * nz) : null;
  const mixed = hasCuts && materials.some(c => c.kind !== 'landform');
  const hasErosion=brows.size>0 || materials.some(c=>c.hasIncision);
  const cutWords = mixed || hasErosion ? new Uint32Array(Math.ceil(nx * nz / 4)) : null;
  const q = v => Math.round(clamp(v, 0, 1) * 255);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = minX + i * s, z = minZ + j * s, o = 2 * (j * nx + i);
    const origin = terrain.macroAt(x, z);
    const m = edits.inside(x, z) ? edits.materialAt(x, z, origin) : null;
    f32[o] = Number.isFinite(m?.horizonY) ? m.horizonY : origin;
    if (!m) continue;
    // A ceiling can occupy the same texel as a grassy floor. Store the
    // exposed profile through the footprint; fragment orientation and
    // altitude separate its moss crown, apron and down-facing horizons.
    let cutFace=0;
    let eroded=m.incision??0;
    // A fitted shore bank can report its own failure scars (src/shore/erodedBank.js).
    let failure=m.failure ?? 0;
    let total=m.formDepth ?? m.carve ?? 0;
    for(const chart of charts) {
      if(!chart.contains(x,z))continue;
      const exposure=terrain.bankEvents?.get(chart.id)?.disturbanceAt?.(x,z)??1;
      if(exposure<=0)continue;
      cutFace=Math.max(cutFace,exposure*chart.surfaceMask(x,z));
      const [nx,nz]=chart.outward;
      const r=-(x-chart.toe[0])*nx-(z-chart.toe[1])*nz;
      const crest=terrain.groundHeight(x-nx*(chart.width-r),z-nz*(chart.width-r));
      f32[o]+=(crest-f32[o])*cutFace;
      const survey=brows.get(chart);
      if(survey) {
        const surveyed=survey(x,z);
        const {bed,brow,failure:collapsed}=surveyed,weight=exposure*surveyed.weight;
        eroded=Math.max(eroded,weight);
        failure=Math.max(failure,collapsed*weight);
        f32[o]+=(brow-f32[o])*weight;
        total+=(brow-bed-total)*weight;
      }
    }
    const inside = Math.max(eroded, cutFace, m.form ? m.exposedSoil : smooth(0.015, 0.12, m.carve ?? 0), m.exposure ?? 0);
    const cell = j * nx + i;
    if (bare && ((m.form && m.exposedSoil >= .85) || cutFace > .25)) bare[cell] = 1;
    if (cutWords && m.form) {
      const code=hasErosion ? 128+16*Math.round(7*failure)+Math.round(15*eroded) : 255;
      cutWords[cell >>> 2] |= code << (8 * (cell & 3));
    }
    const organic = q(m.peat ?? 0);
    if (organic && inside > 0) {
      peatWords ??= new Uint32Array(Math.ceil(nx * nz / 4));
      peatWords[cell >>> 2] |= organic << (8 * (cell & 3));
    }
    words[o + 1] = (q(inside) | q(m.wet ?? 0) << 8 | q(m.rim ?? 0) << 16 | q(total / 4) << 24) >>> 0;
  }
  // The GPU grass placement jitters roots inside each support texel. Keep
  // its entire footprint out of mapped bare soil, including on painted turf.
  function excludesGrass(x,z,padding=0) {
    const u=(x-minX)/s, v=(z-minZ)/s, r=padding/s;
    if(u < -.5-r || v < -.5-r || u > nx-.5+r || v > nz-.5+r)return false;
    const i0=Math.max(0,Math.round(u-r)), i1=Math.min(nx-1,Math.round(u+r));
    const j0=Math.max(0,Math.round(v-r)), j1=Math.min(nz-1,Math.round(v+r));
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++)if(bare[j*nx+i])return true;
    return false;
  }
  function cutIntersects(x0,z0,x1,z1) {
    const ix0=Math.max(0,Math.floor((x0-minX)/s)), ix1=Math.min(nx-1,Math.ceil((x1-minX)/s));
    const iz0=Math.max(0,Math.floor((z0-minZ)/s)), iz1=Math.min(nz-1,Math.ceil((z1-minZ)/s));
    for(let j=iz0;j<=iz1;j++)for(let i=ix0;i<=ix1;i++) {
      const k=j*nx+i;
      if((words[2*k+1]&0xffffff) && (!cutWords || ((cutWords[k>>>2]>>>(8*(k&3)))&255)))return true;
    }
    return false;
  }
  return {minX, minZ, step: s, nx, nz, words, cutWords, hasCuts, hasErosion, peatWords, hasPeat: !!peatWords, cutIntersects,
    relief: edits.list.some(c => c.reliefCharts?.length),
    excludesGrass: bare ? excludesGrass : null};
}

export const landformWGSL = /* wgsl */ `
struct Landform { valid:bool, origin:f32, mask:vec4f, peat:f32, cut:f32, erosion:f32, failure:f32 }
fn lfPeat(base:u32,cell:u32)->f32 {
  let word=grassCover[base+cell/4u];
  return f32((word>>(8u*(cell%4u))) & 255u)/255.0;
}
fn landformAt(xz:vec2f)->Landform {
  var r:Landform; r.valid=false; r.peat=0.0; r.cut=0.0; r.origin=0.0; r.mask=vec4f(0);
  if(coverHeader(22u)==0.0){return r;}
  let nx=i32(coverHeader(19u)); let nz=i32(coverHeader(20u));
  let q=(xz-vec2f(coverHeader(16u),coverHeader(17u)))/coverHeader(18u);
  if(q.x<0.0 || q.y<0.0 || q.x>f32(nx-1)-.001 || q.y>f32(nz-1)-.001){return r;}
  let i=vec2i(floor(q)); let f=q-floor(q);
  let o=i32(coverHeader(21u))+2*(i.y*nx+i.x); let row=2*nx;
  let m=mix(mix(unpack4x8unorm(grassCover[o+1]),unpack4x8unorm(grassCover[o+3]),f.x),
            mix(unpack4x8unorm(grassCover[o+row+1]),unpack4x8unorm(grassCover[o+row+3]),f.x),f.y);
  if(m.x<.002 && m.z<.002 && m.y<.002){return r;}
  let h=mix(mix(bitcast<f32>(grassCover[o]),bitcast<f32>(grassCover[o+2]),f.x),
            mix(bitcast<f32>(grassCover[o+row]),bitcast<f32>(grassCover[o+row+2]),f.x),f.y);
  let peatBase=u32(coverHeader(23u));
  if(peatBase>0u && m.x>.002){
    let cell=u32(i.y*nx+i.x); let stride=u32(nx);
    r.peat=mix(mix(lfPeat(peatBase,cell),lfPeat(peatBase,cell+1u),f.x),
               mix(lfPeat(peatBase,cell+stride),lfPeat(peatBase,cell+stride+1u),f.x),f.y);
  }
  let mode=coverHeader(22u);
  let cuts=u32(abs(mode));
  if(cuts==2u){r.cut=1.0;}
  if(cuts>2u){
    let cell=u32(i.y*nx+i.x); let stride=u32(nx);
    let code=vec4f(lfPeat(cuts,cell),lfPeat(cuts,cell+1u),lfPeat(cuts,cell+stride),lfPeat(cuts,cell+stride+1u));
    let blend=vec4f((1.0-f.x)*(1.0-f.y),f.x*(1.0-f.y),(1.0-f.x)*f.y,f.x*f.y);
    if(mode<0.0) {
      r.cut=dot(step(vec4f(.5),code),blend);
      let bits=vec4u(round(255.0*code));
      r.erosion=dot(vec4f(bits & vec4u(15u))/15.0,blend);
      r.failure=dot(vec4f((bits >> vec4u(4u)) & vec4u(7u))/7.0,blend);
    }else{r.cut=dot(code,blend);}
  }
  r.valid=true; r.origin=h; r.mask=m;
  return r;
}
fn lfHash(p:vec2f)->f32 {
  var q=fract(vec3f(p.x,p.y,p.x+p.y)*.1031);
  q+=dot(q,q.yzx+vec3f(33.33));
  return fract((q.x+q.y)*q.z);
}
fn lfNoise(p:vec2f)->f32 {
  let c=floor(p); let t=fract(p); let w=t*t*(3.0-2.0*t);
  return mix(mix(lfHash(c),lfHash(c+vec2f(1,0)),w.x),mix(lfHash(c+vec2f(0,1)),lfHash(c+vec2f(1,1)),w.x),w.y);
}
// A value noise faded to its mean once a pixel covers its cell.
fn lfDetail(p:vec2f,freq:f32,footprint:f32)->f32 {
  return mix(lfNoise(p*freq),.5,smoothstep(.35,1.0,footprint*freq));
}
struct FaceSample { color:vec3f, height:f32, rough:f32, ao:f32, normalXY:vec2f }
// Sample the existing metric humus chart on this plane of the bank face.
fn shorePeatFace(base:FaceSample, p:vec2f, organic:f32, wet:f32)->FaceSample {
  if(organic<=.002){return base;}
  let uv=p/.62;
  let chart=rootPlateTile(uv,vec2f(1,0),dpdx(uv),dpdy(uv));
  let grain=clamp(dot(chart[0].rgb,vec3f(.2126,.7152,.0722))/.0664,.20,3.0);
  let fibre=lfNoise(p*vec2f(2.4,5.1));
  let humus=mix(vec3f(.060,.041,.025),vec3f(.080,.058,.037),fibre)*grain;
  var out=base;
  out.color=mix(base.color,humus*(1.0-.27*wet),organic);
  out.rough=mix(base.rough,mix(clamp(chart[0].a,.54,.94),.54,.48*wet),organic);
  out.ao=mix(base.ao,chart[1].b,organic);
  out.height=mix(base.height,.018*(chart[1].a-.5)+.004*(fibre-.5),organic);
  return out;
}

// The exposed profile on one projection plane: u runs along the face, y up.
fn landformFace(u:f32,y:f32,depth:f32,total:f32,fp:f32,peat:f32,wet:f32)->FaceSample {
  var o:FaceSample;
  let p=vec2f(u,y);
  // Horizon boundaries wander laterally and thicken/thin along the face.
  let warp=.05*(lfNoise(vec2f(u*1.3,depth*2.0))-.5)+.11*(lfNoise(vec2f(u*.27,3.7))-.5);
  let d=depth+warp;
  let grain=lfDetail(p,38.0,fp)*.6+lfDetail(p,97.0,fp)*.4;
  let blot=lfNoise(p*vec2f(2.1,3.3));
  // Podzol horizons (linear albedo).
  let humus=vec3f(.032,.024,.016);
  let eluvial=mix(vec3f(.150,.141,.122),vec3f(.168,.160,.140),blot);
  let illuvial=mix(vec3f(.128,.070,.034),vec3f(.118,.084,.050),smoothstep(.30,.75,d));
  let sand=mix(vec3f(.158,.128,.086),vec3f(.145,.132,.104),lfNoise(vec2f(u*.6,y*1.7)));
  var c=mix(humus,eluvial,smoothstep(.075,.12,d));
  c=mix(c,illuvial,smoothstep(.22,.31,d+.03*(blot-.5)));
  c=mix(c,sand,smoothstep(.62,.85,d));
  // Thin laminations in the deeper sand, rinsed rills running down the face.
  let lam=sin((y+.06*lfNoise(vec2f(u*.8,y*2.0)))*61.0)*.5+.5;
  c*=1.0+.07*(lam-.5)*smoothstep(.6,.9,d)*(1.0-smoothstep(.04,.12,fp));
  let rill=lfNoise(vec2f(u*3.1,y*.22))*.7+lfNoise(vec2f(u*7.7,y*.5))*.3;
  let rinse=smoothstep(.55,.85,rill)*smoothstep(.2,.5,d);
  c=mix(c,c*vec3f(1.08,1.06,1.02),rinse*.6);
  c*=.80+.40*grain;
  // Stones in the till and sand.
  let cell=floor(p*7.0); let h=lfHash(cell+vec2f(17.0,3.0));
  let centre=(cell+vec2f(.25+.5*lfHash(cell),.25+.5*lfHash(cell+vec2f(5.0,1.0))))/7.0;
  let r=.012+.035*h;
  let stone=(1.0-smoothstep(r*.75,r,length(p-centre)))*step(.62,h)*smoothstep(.35,.7,d)*(1.0-smoothstep(.03,.09,fp));
  c=mix(c,vec3f(.105,.104,.098)*(.75+.5*lfHash(cell+vec2f(9.0,9.0))),stone);
  // Roots: a mat in the humus, and runners down through the upper horizons.
  let rp=p*vec2f(1.7,1.1)+vec2f(lfNoise(p*vec2f(1.3,.9))*.9,lfNoise(p*vec2f(.7,1.9)+4.0)*.6);
  let ridge=abs(lfNoise(rp)-.5);
  let rootFade=1.0-smoothstep(.15,.85,d);
  let runner=(1.0-smoothstep(.006,.022+.02*fp,ridge))*rootFade;
  let fine=(1.0-smoothstep(.0,.05,abs(lfDetail(p*vec2f(5.0,3.0),1.0,fp*5.0)-.5)))*(1.0-smoothstep(.04,.22,d))*.7;
  let roots=clamp(max(runner,fine),0.0,1.0)*(1.0-smoothstep(.02,.06,fp));
  c=mix(c,vec3f(.046,.031,.020)*(.8+.4*blot),roots*.85);
  o.color=c;
  o.height=.006*grain+.010*rill+.007*roots+.020*stone+.012*smoothstep(.22,.31,d)-.008*rinse;
  o.rough=mix(.86,.70,rinse)*(1.0-.12*stone);
  // The sod and root mat overhang a recessed band beneath them.
  o.ao=1.0-.42*exp(-pow((d-.17)/.075,2.0))*smoothstep(.25,.9,total);
  return shorePeatFace(o,p,peat,wet);
}
// The mineral quarter of the root-plate atlas is a registered 0.62 m
// excavated soil scan. Depth below intact turf determines the horizons;
// the scan supplies clast scale, occlusion, roughness and parallax relief.
fn cutFace(p:vec2f,depth:f32,total:f32)->FaceSample {
  let warp=lfNoise(p*vec2f(.71,.32))-.5;
  let seam=lfNoise(p*vec2f(2.4,.51)+3.7)-.5;
  let uv=(p+vec2f(.15*warp,.11*seam))/.62;
  let chart=rootPlateTile(uv,vec2f(0,0),dpdx(uv),dpdy(uv));
  let grain=clamp(dot(chart[0].rgb,vec3f(.2126,.7152,.0722))/.087,.23,2.50);
  let d=depth+.19*warp+.054*seam+.030*(chart[1].a-.5);
  let roots=1.0-smoothstep(.03,.13,d);
  let leached=(1.0-roots)*(1.0-smoothstep(.13+.12*warp,.26+.14*warp,d));
  let rusty=(1.0-roots-leached)*(1.0-smoothstep(.42,.93,d+.32*seam));
  let till=1.0-roots-leached-rusty;
  let pigment=roots*vec3f(.043,.029,.019)+leached*vec3f(.134,.124,.103)+
              rusty*vec3f(.109,.065,.037)+till*mix(vec3f(.118,.094,.069),vec3f(.155,.131,.094),.5+warp);
  let rill=lfNoise(vec2f(p.x*3.1+.66*seam,p.y*1.72));
  let seep=smoothstep(.54,.77,rill)*smoothstep(.20,.75,d);
  var face:FaceSample;
  face.color=pigment*grain*(1.0-.18*seep);
  face.height=.021*(chart[1].a-.5)-.009*seep+.005*roots;
  face.normalXY=(2.0*chart[1].rg-1.0)*vec2f(1,-1);
  face.rough=mix(clamp(chart[0].a,.52,.98),.57,.46*seep);
  let underLip=(d-.14)/.082;
  face.ao=chart[1].b*(1.0-.26*exp(-underLip*underLip)*smoothstep(.25,.9,total));
  return face;
}
struct LandformWall { exposure:f32, color:vec3f, normal:vec3f, rough:f32, ao:f32 }
fn intactWall(world:vec3f,n:vec3f,lf:Landform)->LandformWall {
  var w:LandformWall;
  w.exposure=0.0; w.color=vec3f(0); w.normal=n; w.rough=.8; w.ao=1.0;
  let depth=lf.origin-world.y;
  let total=lf.mask.w*4.0;
  let steep=1.0-n.y;
  let fp=max(length(dpdx(world)),length(dpdy(world)));
  // Moss holds the gentler parts of a face and clings in patches; shallow
  // draws stay mostly clothed. Bare soil wants a steep face below the lip.
  let patchy=lfNoise(world.xz*.55+vec2f(world.y*.8,0.0))*.65+lfNoise(world.xz*1.7)*.35;
  let clothed=mix(.45,1.0,smoothstep(.45,1.4,total));
  var e=lf.mask.x*smoothstep(.14,.34,steep+.10*(patchy-.5))*smoothstep(.05,.15,depth)*clothed;
  e*=smoothstep(.22,.42,patchy+.25*smoothstep(.35,.7,steep));
  // Root-bound fill exposes humus below its turf on steep faces, even on a
  // short bank. At the shoulder the underlying sod grades through as before.
  e=max(e,lf.peat*lf.mask.x*smoothstep(.08,.38,steep)*smoothstep(0.0,.08,depth));
  w.exposure=clamp(e,0.0,1.0);
  if(w.exposure<.002){return w;}
  if(lf.cut>.5 && lf.peat<=.002) {
    // At a crest the vertical mapping collapses towards a line. Include
    // the horizontal projection and use the registered scan normals;
    // finite differences of filtered texels elongate at a grazing angle.
    var weights=pow(abs(n),vec3f(6.0));
    weights/=dot(weights,vec3f(1));
    var detail=vec3f(0); w.color=vec3f(0); w.rough=0.0; w.ao=0.0;
    for(var axis=0u;axis<3u;axis++){
      let weight=weights[axis];
      if(weight<.003){continue;}
      let p=select(select(world.xy,world.xz,axis==1u),world.zy,axis==0u);
      let face=cutFace(p,depth,total);
      let xy=face.normalXY;
      let gradient=select(select(vec3f(xy,0),vec3f(xy.x,0,xy.y),axis==1u),vec3f(0,xy.y,xy.x),axis==0u);
      detail+=weight*gradient;
      w.color+=weight*face.color; w.rough+=weight*face.rough; w.ao+=weight*face.ao;
    }
    w.normal=normalize(n+.85*(detail-dot(n,detail)*n));
    let wetFoot=smoothstep(total-.35,total+.05,depth)*lf.mask.y;
    w.color*=1.0-.32*wetFoot; w.rough=mix(w.rough,.55,wetFoot);
    return w;
  }
  // Two vertical projection planes, weighted toward the face direction.
  var wx=pow(abs(n.x),4.0); var wz=pow(abs(n.z),4.0);
  let sum=max(wx+wz,1e-4); wx/=sum; wz/=sum;
  let a=landformFace(world.z,world.y,depth,total,fp,lf.peat,lf.mask.y);
  let b=landformFace(world.x,world.y,depth,total,fp,lf.peat,lf.mask.y);
  w.color=a.color*wx+b.color*wz;
  w.rough=a.rough*wx+b.rough*wz;
  w.ao=a.ao*wx+b.ao*wz;
  let h=a.height*wx+b.height*wz;
  // Bump from the procedural height in metres (screen-space derivatives).
  let px=dpdx(world); let py=dpdy(world);
  let rx=cross(py,n); let ry=cross(n,px);
  let det=dot(px,rx);
  let grad=(rx*dpdx(h)+ry*dpdy(h))/(select(-1.0,1.0,det>=0.0)*max(abs(det),1e-14));
  w.normal=normalize(n-grad*min(1.0,.7/max(.001,length(grad))));
  // The damp foot of the wall.
  let foot=smoothstep(total-.35,total+.05,depth)*lf.mask.y;
  w.color*=1.0-.32*foot; w.rough=mix(w.rough,.55,foot);
  return w;
}

// A rigid scan basis per projection. Sorting moves the boundary between
// cohesive soil and gravel. It never stretches grains as the boundary moves.
fn bankSediment(p:vec2f,dx:vec2f,dy:vec2f,axis:u32,pigment:vec3f,
                gravel:f32,humus:f32,turf:f32,damp:f32)->FaceSample {
  let phase=vec2f(.23,.71)+f32(axis)*vec2f(.37,.53);
  let turn=mat2x2f(.903,.430,-.430,.903);
  let fineUV=p/.325+phase;
  let gravelUV=turn*p/2.17+phase.yx;
  let gx=turn*dx/2.17; let gy=turn*dy/2.17;
  let gravelProps=textureSampleGrad(properties,tileSampler,gravelUV,3,gx,gy).rgb;
  let gravelRGB=textureSampleGrad(albedos,tileSampler,gravelUV,3,gx,gy).rgb;
  let gravelNormal=textureSampleGrad(normals,tileSampler,gravelUV,3,gx,gy).rgb*2.0-1.0;
  let fineProps=textureSampleGrad(properties,tileSampler,fineUV,4,dx/.325,dy/.325).rgb;
  let fineRGB=textureSampleGrad(albedos,tileSampler,fineUV,4,dx/.325,dy/.325).rgb;
  let fineNormal=textureSampleGrad(normals,tileSampler,fineUV,4,dx/.325,dy/.325).rgb*2.0-1.0;

  // Low and high parts of each actual stone inherit one set of PBR
  // channels. The same retained clasts emerge through pockets of dark mould.
  let L=vec3f(.2126,.7152,.0722);
  let coat=.697-.22*gravel+.045*(fineProps.b-.5);
  let exposed=smoothstep(coat-.018,coat+.022,gravelProps.b);
  let fines=pigment*clamp(fineRGB/vec3f(.078,.073,.064),vec3f(.24),vec3f(2.4));
  let chroma=mix(vec3f(dot(gravelRGB,L)),gravelRGB,.51);
  let aggregate=chroma*mix(vec3f(1.38,1.15,.96),vec3f(1.03,1.01,.92),damp);
  var f:FaceSample;
  f.color=mix(fines,aggregate,exposed)*(1.0-.33*damp);
  let fineSlope=fineNormal.xy/max(.46,fineNormal.z);
  let gravelSlope=transpose(turn)*gravelNormal.xy/max(.40,gravelNormal.z);
  f.normalXY=mix(fineSlope,gravelSlope,exposed);
  f.rough=mix(.54+.43*fineProps.g,clamp(gravelProps.g,.52,.97),exposed);
  f.ao=mix(fineProps.r,gravelProps.r,exposed);

  // The root plate scan contains both a broken humus horizon and a living
  // moss/needle surface. Preserve its photographed colour, mineral flecks
  // and dark pores, with the loose lag visible through eroded patches.
  for(var layer=0u;layer<2u;layer++) {
    let living=layer==1u;
    let mask=select(humus,turf,living);
    if(mask<.16){continue;}
    let tile=select(vec2f(1,0),vec2f(0,1),living);
    let tissue=rootPlateTile(p/.62+phase,tile,dx/.62,dy/.62);
    let height=tissue[1].a;
    let cover=smoothstep(.43,.64,mask+.39*(height-.45))*(1.0-.69*exposed*(1.0-turf));
    // The donor contains sunlit yellow leaves. Shade surviving moss to the
    // adjacent woodland floor while retaining the twig and leaf outlines.
    let moss=mix(vec3f(dot(tissue[0].rgb,L)),tissue[0].rgb,.52)*vec3f(.28,.39,.39);
    let mould=tissue[0].rgb*vec3f(.65,.69,.74);
    f.color=mix(f.color,select(mould,moss,living)*(1.0-.28*damp),cover);
    let xy=(2.0*tissue[1].rg-1.0)*vec2f(1,-1);
    f.normalXY=mix(f.normalXY,xy/max(.42,sqrt(max(.02,1.0-dot(xy,xy)))),cover);
    f.rough=mix(f.rough,tissue[0].a,cover);
    f.ao=mix(f.ao,tissue[1].b,cover);
  }
  return f;
}

fn blot2(world:vec3f)->f32 { return lfNoise(world.xz*5.1+vec2f(world.y*3.3,0.0)); }
fn erodedWall(world:vec3f,n:vec3f,lf:Landform,soil:vec4f,parcelWeight:f32)->LandformWall {
  let below=lf.origin-world.y;
  let bedHeight=4.0*lf.mask.w-below;
  let s=dot(world.xz,vec2f(.93,-.37));
  let reach=lfNoise(world.xz*.55);
  let pocket=lfNoise(vec2f(1.37*s+.19*world.y,.62*world.y));
  let mottling=lfNoise(vec2f(4.3*s,5.7*world.y)+2.2*pocket);
  // Do not continue a horizon through a collapsed window. At an intact
  // brow, pockets of root-filled dark earth can cut into the underlying B.
  let organicDepth=.10+.24*reach+.38*smoothstep(.55,.83,pocket);
  // Along-face coordinate of an upright wall. Runoff from the rim streaks
  // the face vertically and the horizon boundaries wander along it, so no
  // stratum reads as a continuous horizontal band.
  let hn=length(n.xz);
  let along=dot(world.xz,vec2f(-n.z,n.x))/max(.25,hn);
  // Only relief-faced banks (src/bankRelief.js) use the upright-face terms.
  let upright=smoothstep(.45,.85,hn)*step(.5,coverHeader(24u));
  let streak=lfNoise(vec2f(along*3.3,world.y*.31))*.62+lfNoise(vec2f(along*8.7,world.y*.83))*.38;
  let wander=(lfNoise(vec2f(along*.62,2.7))-.5)*.34+(streak-.5)*.16;
  let horizon=below+.053*(mottling-.5)+upright*wander;
  let organic=1.0-smoothstep(organicDepth-.055,organicDepth+.11,horizon);
  let pale=(1.0-organic)*(1.0-smoothstep(organicDepth+.06,organicDepth+.21,horizon))*smoothstep(.38,.69,reach+.20*(pocket-.5));
  let rusty=(1.0-organic-pale)*(1.0-smoothstep(.65+.37*reach,1.08+.50*pocket,horizon));
  // Fine bedding persists in fragments around the scours. The lower lenses
  // run at their depositional dip, independently of the shape of the turf.
  let layerY=world.y+.042*s+.19*(reach-.5)+.095*(pocket-.5);
  let bed=lfNoise(vec2f(.49*s,5.7*layerY)+mottling*.09);
  let seam=smoothstep(.51,.81,bed)*smoothstep(.24,.72,horizon)*(1.0-.75*upright);
  let run=lfNoise(vec2f(2.72*s+.13*world.y+.32*pocket,.46*world.y));
  let seep=smoothstep(.56,.82,run+.14*(mottling-.5));
  let apron=1.0-smoothstep(.06+.13*reach,.38+.31*pocket,bedHeight);
  let damp=mix(clamp(.19*seep+.69*apron+.24*seep*apron+.12*lf.mask.y+.27*lf.failure,0.0,1.0),soil.w,parcelWeight*.76);
  var sand=mix(vec3f(.152,.112,.071),vec3f(.216,.178,.128),reach*.64+bed*.36);
  sand=mix(sand,vec3f(.098,.060,.036),seam*.75);
  var pigment=sand*(1.0-organic-pale-rusty)+vec3f(.042,.021,.010)*organic+
      vec3f(.183,.149,.106)*pale+mix(vec3f(.110,.053,.024),vec3f(.155,.081,.037),pocket)*rusty;
  pigment=mix(pigment,mix(vec3f(.080,.051,.030),vec3f(.119,.091,.064),bed),apron*.78);
  // The root mat of an upright crest is fibrous: pale bark of fine roots and
  // grey-brown mineral crumbs break up the dark organic horizon.
  let fibre=lfNoise(vec2f(along*13.0+.4*streak,world.y*2.2))*.6+lfNoise(vec2f(along*29.0,world.y*5.3))*.4;
  pigment=mix(pigment,mix(vec3f(.112,.080,.052),vec3f(.088,.074,.060),blot2(world)),organic*upright*(.25+.5*smoothstep(.52,.78,fibre)));
  // A veneer of washed fines coats the upright face in vertical streaks.
  let veneer=upright*(1.0-organic)*(.22+.46*smoothstep(.30,.80,streak));
  pigment=mix(pigment,mix(vec3f(.118,.088,.058),vec3f(.150,.118,.080),lfNoise(vec2f(along*1.7,world.y*.2))),veneer);
  // Where a roof has failed, rotated patches of humus and its moss skin
  // travel down the scar. There is no continuous E or B horizon here.
  let churn=smoothstep(.32,.68,.59*pocket+.41*mottling+.21*reach);
  let slip=mix(smoothstep(.07,.87,lf.failure),soil.z,parcelWeight)*(.72+.28*churn);
  // Exposed slip surfaces sort into pockets of coarse material and lumps
  // of cohesive organic soil. There is also lag in the intact bay at its
  // foot. The scoured sandy upper beds keep their existing stratification.
  let attachedMat=(1.0-smoothstep(.56,1.08,horizon))*(1.0-smoothstep(.04,.64,n.y))*(1.0-slip);
  let gravel=mix((1.0-.86*attachedMat)*clamp(.19+.55*apron+.52*slip+.47*seam+.29*(pocket-.5),0.0,1.0),soil.x,parcelWeight*.62);
  let freshlyTorn=mix(vec3f(.096,.071,.048),vec3f(.055,.037,.023),churn);
  pigment=mix(pigment,freshlyTorn,slip*.84);
  // A torn mat has live tips only on the light-facing surface with humus
  // underneath. Remnant patches on a slump stop before the washed foot.
  let crags=lfNoise(world.xz*4.3+world.y*vec2f(1.4,-2.1));
  let skinDepth=below+.11*(pocket-.5)+.055*(crags-.5);
  let turfTop=(1.0-smoothstep(.025,.16,skinDepth))*smoothstep(.29,.80,n.y)*
              (.29+.63*smoothstep(.31,.67,.64*pocket+.36*crags));
  let turfBlock=slip*smoothstep(.61,.77,.53*pocket+.29*crags+.18*reach)*
                smoothstep(.47,.80,n.y)*(1.0-.82*apron);
  let turf=max(turfTop,max(turfBlock,parcelWeight*soil.z*smoothstep(.62,.85,soil.y)*smoothstep(.48,.85,n.y)));
  let humus=mix(max(max(organic*(.65+.32*crags),attachedMat*.78),slip*smoothstep(.48,.81,.65*pocket+.35*crags)),soil.y,parcelWeight*.68);
  let gx=dpdx(world); let gy=dpdy(world);
  var weight=pow(abs(n),vec3f(8)); weight/=dot(weight,vec3f(1));
  var color=vec3f(0); var normal=vec3f(0); var ao=0.0; var rough=0.0;
  for(var axis=0u;axis<3u;axis++) {
    let w=weight[axis];
    if(w<.003){continue;}
    let p=select(select(world.xy,world.xz,axis==1u),world.zy,axis==0u);
    let dx=select(select(gx.xy,gx.xz,axis==1u),gx.zy,axis==0u);
    let dy=select(select(gy.xy,gy.xz,axis==1u),gy.zy,axis==0u);
    let f=bankSediment(p,dx,dy,axis,pigment,gravel,humus,turf,damp);
    let xy=f.normalXY;
    normal+=w*select(select(vec3f(xy,0),vec3f(xy.x,0,xy.y),axis==1u),vec3f(0,xy.y,xy.x),axis==0u);
    color+=w*f.color; ao+=w*f.ao; rough+=w*f.rough;
  }
  let h=-.016*seam-.012*seep+.012*organic;
  let rx=cross(gy,n); let ry=cross(n,gx); let det=dot(gx,rx);
  let gradient=(rx*dpdx(h)+ry*dpdy(h))/(select(-1.0,1.0,det>=0.0)*max(abs(det),1e-14));
  let grainNormal=normal-n*dot(n,normal);
  let mapped=normalize(n+grainNormal-gradient*min(1.0,.48/max(.001,length(gradient))));
  rough=mix(rough,.54,.42*damp);
  let steep=1.0-n.y;
  let skin=smoothstep(.045,.44,steep+.14*(pocket-.5))*smoothstep(-.095,.055,horizon);
  // Apron fines and fallen clods continue onto upward-facing triangles.
  // Its ragged edge recedes toward the intact grass beyond the toe.
  let debris=apron*(.60+.36*smoothstep(.32,.68,reach+.32*(mottling-.5)));
  let mantle=slip*smoothstep(-.04,.24,horizon)*(.82+.18*churn);
  return LandformWall(clamp(lf.mask.x*max(max(skin,mantle),max(debris,turfTop)),0.0,1.0),color,mapped,rough,ao);
}
fn landformWall(world:vec3f,n:vec3f,lf:Landform,soil:vec4f,parcelWeight:f32)->LandformWall {
  if(lf.erosion<.002){return intactWall(world,n,lf);}
  let bank=erodedWall(world,n,lf,soil,parcelWeight);
  if(lf.erosion>.998){return bank;}
  let old=intactWall(world,n,lf);
  let e=mix(old.exposure,bank.exposure,lf.erosion);
  let t=bank.exposure*lf.erosion/max(.0001,e);
  return LandformWall(e,mix(old.color,bank.color,t),normalize(mix(old.normal,bank.normal,t)),
                      mix(old.rough,bank.rough,t),mix(old.ao,bank.ao,t));
}
`;
