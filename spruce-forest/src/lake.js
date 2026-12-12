// Lakes: an authored outline and water level become a carved basin in the
// terrain (the same height path as the windthrow pits and the road), a
// shared signed-distance field for planting, grass and props, a shore
// substrate for the ground shader and a water surface for the renderer.
//
// Document: ground.water.lakes = [{id, outline:[[x,z],...], level?, maxDepth?}]
//   outline  closed polygon in world metres (>= 3 points, no closing repeat);
//            it is smoothed (closed Catmull-Rom) and given a natural irregular
//            shoreline (coves and points) by a seeded periodic perturbation.
//   level    water surface height (m). Default: 0.10 m below the lowest
//            natural ground along the shoreline, so the banks always contain it.
//   maxDepth deepest point below the level (m). Default from the lake size.
//
// Water bodies (ground.water.bodies, lead decision #2909) are fitted by the
//   planner (src/waterBodies.js + src/bogFit.js) and registered here as
//   `fitted` entries: {id, outline, rings?, fitted:true, kind:'lake'|'pond'|
//   'pool', level, maxDepth, optics, body?}; their basins are already in the
//   terrain earthwork. Each bog pool is its own entry at its own level.
// Optics presets: 'humic' (forest lake default, tea-brown, bed lost within a
//   metre), 'clear' (visible bed, refraction, sky/treeline reflection),
//   'bogpool' (bog pools: dark tea, nearly opaque, mirror).
import {fields, finite, record} from './documentFields.js';

const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};
const TAU=Math.PI*2;

function hash(x,z,seed) {
  let k=Math.imul(x,0x6d2b79f5)^Math.imul(z,0x165667b1)^seed;
  k=Math.imul(k^(k>>>16),0x45d9f3b);
  return ((k^(k>>>16))>>>0)/4294967296;
}
export function lakeNoise(x,z,seed) {
  const ix=Math.floor(x),iz=Math.floor(z);
  const a=smooth(0,1,x-ix),b=smooth(0,1,z-iz);
  const x0=hash(ix,iz,seed)*(1-a)+hash(ix+1,iz,seed)*a;
  const x1=hash(ix,iz+1,seed)*(1-a)+hash(ix+1,iz+1,seed)*a;
  return x0*(1-b)+x1*b;
}
function seedOf(text,seed) {
  let h=seed^0x2545f491;
  for(const c of String(text)) h=Math.imul(h^c.charCodeAt(0),0x01000193);
  return h|0;
}

// maxLakes: authored outlines; maxSurfaces: all drawn water surfaces of the
// field (authored lakes + fitted lakes, ponds and individual bog pools).
export const LAKE_LIMITS={maxLakes:4,maxSurfaces:32,maxPoints:256,maxSpan:160};
export const WATER_OPTICS=['humic','clear','bogpool'];
const defaultOptics=kind=>kind==='pool' || kind==='bog' ? 'bogpool' : 'humic';

// Authored ground.water.lakes entries as lake-field documents.
const openWaterDocs=water=>water?.lakes ?? [];

export function validateWaterDocument(water) {
  fields(water,'water',['lakes']);
  if(!Array.isArray(water.lakes)) throw new TypeError('water.lakes must be an array');
  if(water.lakes.length>LAKE_LIMITS.maxLakes) throw new RangeError('water.lakes holds at most '+LAKE_LIMITS.maxLakes+' lakes');
  const ids=new Set();
  for(const [i,lake] of water.lakes.entries()) {
    const path='water.lakes['+i+']';
    fields(lake,path,['id','outline','level','maxDepth','optics','extras']);
    if('optics' in lake && !WATER_OPTICS.includes(lake.optics)) throw new TypeError(path+'.optics must be one of '+WATER_OPTICS.join(', '));
    if(typeof lake.id!=='string' || !lake.id.trim() || ids.has(lake.id)) throw new TypeError(path+'.id must be a unique nonempty string');
    ids.add(lake.id);
    if(!Array.isArray(lake.outline) || lake.outline.length<3 || lake.outline.length>LAKE_LIMITS.maxPoints)
      throw new TypeError(path+'.outline must hold 3 to '+LAKE_LIMITS.maxPoints+' [x,z] points');
    let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
    for(const [k,p] of lake.outline.entries()) {
      if(!Array.isArray(p) || p.length!==2) throw new TypeError(path+'.outline['+k+'] must be [x,z]');
      finite(p[0],path+'.outline['+k+'][0]');finite(p[1],path+'.outline['+k+'][1]');
      minX=Math.min(minX,p[0]);maxX=Math.max(maxX,p[0]);minZ=Math.min(minZ,p[1]);maxZ=Math.max(maxZ,p[1]);
    }
    if(Math.max(maxX-minX,maxZ-minZ)>LAKE_LIMITS.maxSpan) throw new RangeError(path+' spans more than '+LAKE_LIMITS.maxSpan+' m');
    if(Math.min(maxX-minX,maxZ-minZ)<1.5) throw new RangeError(path+' is narrower than 1.5 m');
    if('level' in lake) finite(lake.level,path+'.level',-1000,1000);
    if('maxDepth' in lake) finite(lake.maxDepth,path+'.maxDepth',.2,12);
    if('extras' in lake) record(lake.extras,path+'.extras');
  }
}

// Closed centripetal-free uniform Catmull-Rom through the authored points,
// resampled at about `spacing` metres.
function smoothOutline(points,spacing) {
  const n=points.length,dense=[];
  for(let i=0;i<n;i++) {
    const p0=points[(i-1+n)%n],p1=points[i],p2=points[(i+1)%n],p3=points[(i+2)%n];
    const steps=Math.max(2,Math.ceil(Math.hypot(p2[0]-p1[0],p2[1]-p1[1])/(spacing*.5)));
    for(let s=0;s<steps;s++) {
      const t=s/steps,t2=t*t,t3=t2*t;
      const f=k=>.5*(2*p1[k]+(-p0[k]+p2[k])*t+(2*p0[k]-5*p1[k]+4*p2[k]-p3[k])*t2+(-p0[k]+3*p1[k]-3*p2[k]+p3[k])*t3);
      dense.push([f(0),f(1)]);
    }
  }
  // Arc-length resample.
  const lengths=[0];
  for(let i=1;i<=dense.length;i++) {
    const a=dense[i-1],b=dense[i%dense.length];
    lengths.push(lengths[i-1]+Math.hypot(b[0]-a[0],b[1]-a[1]));
  }
  const perimeter=lengths[dense.length],count=Math.max(24,Math.round(perimeter/spacing)),out=[];
  let j=0;
  for(let k=0;k<count;k++) {
    const d=perimeter*k/count;
    while(lengths[j+1]<d) j++;
    const a=dense[j],b=dense[(j+1)%dense.length],t=(d-lengths[j])/Math.max(1e-9,lengths[j+1]-lengths[j]);
    out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);
  }
  return {points:out,perimeter};
}
function signedArea(p) {
  let a=0;
  for(let i=0;i<p.length;i++){const q=p[i],r=p[(i+1)%p.length];a+=q[0]*r[1]-r[0]*q[1];}
  return a*.5;
}
// Coves and points: a seeded periodic offset along the outward normal.
function naturalShore(points,perimeter,seed) {
  const n=points.length,orient=Math.sign(signedArea(points))||1;
  const waves=[];
  let r=seed>>>0;
  const next=()=>{r=(Math.imul(r,1664525)+1013904223)>>>0;return r/4294967296;};
  for(let k=2;k<=Math.min(40,Math.floor(perimeter/2));k++) {
    const wavelength=perimeter/k;
    // A red spectrum: embayments of several metres carry the shape, short
    // wavelengths only roughen the edge by a few centimetres.
    const amplitude=Math.min(.9,.028*wavelength**1.25)*(.45+.9*next())*(k<4?.7:1);
    waves.push([k,amplitude,TAU*next()]);
  }
  const offsets=points.map((p,i)=>{
    const theta=TAU*i/n;
    let offset=0;
    for(const [k,amp,phase] of waves) offset+=amp*Math.sin(k*theta+phase);
    return offset;
  });
  // Bound the shoreline slope relative to the smoothed outline so the
  // displacement never folds into spurs or detached loops.
  let steep=0;
  for(let i=0;i<n;i++) {
    const j=(i+1)%n,ds=Math.hypot(points[j][0]-points[i][0],points[j][1]-points[i][1])||1;
    steep=Math.max(steep,Math.abs(offsets[j]-offsets[i])/ds);
  }
  const gain=Math.min(1,.42/Math.max(steep,1e-6));
  return points.map((p,i)=>{
    const a=points[(i-1+n)%n],b=points[(i+1)%n];
    let tx=b[0]-a[0],tz=b[1]-a[1];const l=Math.hypot(tx,tz)||1;tx/=l;tz/=l;
    // Outward normal for a counter-clockwise (positive area) polygon is (tz,-tx).
    const nx=orient*tz,nz=-orient*tx;
    const offset=offsets[i]*gain;
    return [p[0]+nx*offset,p[1]+nz*offset];
  });
}

function segmentDistance2(x,z,ax,az,bx,bz) {
  const dx=bx-ax,dz=bz-az,l=dx*dx+dz*dz;
  const t=l>0?clamp(((x-ax)*dx+(z-az)*dz)/l):0;
  const ex=ax+dx*t-x,ez=az+dz*t-z;
  return ex*ex+ez*ez;
}

// The banks reach this far outside the waterline (m): the widest beach.
export const BANK_REACH=9;

// A `fitted` entry comes from the water-body generator (src/bogFit.js): its
// outline(s) are used as given (`rings`: several pools of one bog), its
// level and depth are set, and its basin is already in the terrain's
// earthwork, so shape() does not carve it again.
function buildLake(doc,seed,index) {
  const lakeSeed=Number.isInteger(doc.seed) ? doc.seed|0 : seedOf(doc.id,seed);
  const rings=doc.fitted ? (doc.rings ?? [doc.outline]) : null;
  let shore;
  if(rings) shore=rings[0];
  else {
    const smoothResult=smoothOutline(doc.outline,.45);
    shore=naturalShore(smoothResult.points,smoothResult.perimeter,lakeSeed);
  }
  const segs=rings ?? [shore];
  const all=rings ? rings.flat() : shore;
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(const [x,z] of all){minX=Math.min(minX,x);maxX=Math.max(maxX,x);minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);}
  const margin=BANK_REACH+1.5;
  const span=Math.max(maxX-minX,maxZ-minZ)+2*margin;
  const cell=Math.max(.25,span/240);
  const gx0=minX-margin,gz0=minZ-margin;
  const nx=Math.ceil((maxX-minX+2*margin)/cell)+1,nz=Math.ceil((maxZ-minZ+2*margin)/cell)+1;
  const sdf=new Float32Array(nx*nz);
  // Bucket segments by row band to keep the exact distance search local.
  const band=4;
  const rows=Math.ceil(nz/band);
  for(let j=0;j<nz;j++) {
    const z=gz0+j*cell;
    // Scanline crossings for the inside test.
    const xs=[];
    for(const ring of segs) for(let i=0;i<ring.length;i++) {
      const a=ring[i],b=ring[(i+1)%ring.length];
      if((a[1]>z)!==(b[1]>z)) xs.push(a[0]+(z-a[1])/(b[1]-a[1])*(b[0]-a[0]));
    }
    xs.sort((p,q)=>p-q);
    let c=0;
    for(let i=0;i<nx;i++) {
      const x=gx0+i*cell;
      while(c<xs.length && xs[c]<x) c++;
      let d2=Infinity;
      for(const ring of segs) for(let k=0;k<ring.length;k++) {
        const a=ring[k],b=ring[(k+1)%ring.length];
        const dz=Math.min(Math.abs(a[1]-z),Math.abs(b[1]-z));
        if(dz*dz>=d2 && (a[1]-z)*(b[1]-z)>0) continue;
        const v=segmentDistance2(x,z,a[0],a[1],b[0],b[1]);
        if(v<d2)d2=v;
      }
      sdf[j*nx+i]=(c%2===1?1:-1)*Math.sqrt(d2);
    }
  }
  void rows;
  let sMax=0,cx=0,cz=0;
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){const v=sdf[j*nx+i];if(v>sMax){sMax=v;cx=gx0+i*cell;cz=gz0+j*cell;}}
  let area=0;
  for(const v of sdf) if(v>0) area+=cell*cell;
  const diameter=2*Math.sqrt(area/Math.PI);
  // kind: 'lake' (authored or fitted), 'pond', 'pool' (bog pool), 'bog'
  // (older registrations of bog pools).
  const kind=doc.kind ?? 'lake';
  const maxDepth=doc.maxDepth ?? (kind==='bog' || kind==='pool' ? clamp(.06*diameter,.35,1.4) : clamp(.11*diameter,.7,4.5));
  const preset=typeof doc.optics==='string' ? doc.optics : doc.optics?.preset;
  const optics=WATER_OPTICS.includes(preset) ? preset : defaultOptics(kind);
  return {id:doc.id,kind,body:doc.body,optics,index,doc,seed:lakeSeed,shore,bounds:{minX,minZ,maxX,maxZ},
    grid:{x0:gx0,z0:gz0,cell,nx,nz,sdf},sMax,center:[cx,cz],area,diameter,maxDepth,level:doc.level};
}

export function sdfAt(lake,x,z) {
  const g=lake.grid;
  const u=(x-g.x0)/g.cell,v=(z-g.z0)/g.cell;
  if(u<0 || v<0 || u>g.nx-1 || v>g.nz-1) return -BANK_REACH-2;
  const i=Math.min(g.nx-2,Math.floor(u)),j=Math.min(g.nz-2,Math.floor(v)),a=u-i,b=v-j;
  const s=g.sdf,k=j*g.nx+i;
  return (s[k]*(1-a)+s[k+1]*a)*(1-b)+(s[k+g.nx]*(1-a)+s[k+g.nx+1]*a)*b;
}

// Bank steepness 0 (beach) .. 1 (cut bank) and its shore parameters.
function bankAt(lake,x,z) {
  const n=.65*lakeNoise(x*.055,z*.055,lake.seed+11)+.35*lakeNoise(x*.16,z*.16,lake.seed+13);
  return smooth(.36,.66,n);
}
export function lakeProfile(lake,x,z) {
  // Bog pools: a peat edge that drops at once, no shelf or beach.
  if(lake.kind==='bog' || lake.kind==='pool') return {steep:1,slope:1.4,shelf:.12,shelfWidth:.3,bankWidth:.9};
  const authored=lake.doc.profile;
  const steep=authored==='gentle' ? .25*bankAt(lake,x,z) : authored==='steep' ? .55+.45*bankAt(lake,x,z) : bankAt(lake,x,z);
  const slope=.10+.52*steep;               // underwater slope at the waterline
  const shelf=.32+.22*lakeNoise(x*.09,z*.09,lake.seed+17); // littoral shelf depth
  const shelfWidth=(2.6-1.9*steep)*(.75+.5*lakeNoise(x*.12,z*.12,lake.seed+19));
  const bankWidth=BANK_REACH*(.62-.48*steep)+.6;
  return {steep,slope,shelf,shelfWidth,bankWidth};
}
// Depth below the level at signed distance s > 0 inside the waterline.
function basinDepth(lake,p,s) {
  const shelfDepth=Math.min(p.shelf,lake.maxDepth*.6);
  const near=shelfDepth*(1-Math.exp(-s*p.slope/shelfDepth));
  const s2=shelfDepth/p.slope+p.shelfWidth;
  const run=Math.max(1.2,(lake.sMax-s2)*.85);
  const t=clamp((s-s2)/run);
  // A rounded drop-off below the shelf to the soft, flat centre.
  const deep=(lake.maxDepth-shelfDepth)*(t*t*(3-2*t)*(.55+.45*t));
  return near+deep;
}

// Registration point for the water-body planner (src/waterBodies.js): its
// `fitted` entries arrive in water.lakes next to the authored outlines and
// share the reservation (intersects), wetnessAt, the shore shading, waterAt
// and the water surface.
export function createLakeField(water,{seed=1729,road=null,protect=null}={}) {
  const docs=openWaterDocs(water);
  if(!docs.length) return null;
  const lakes=docs.map((doc,i)=>buildLake(doc,seed,i));
  const near=(x,z,pad=0)=>lakes.filter(l=>x>=l.bounds.minX-BANK_REACH-pad && x<=l.bounds.maxX+BANK_REACH+pad &&
    z>=l.bounds.minZ-BANK_REACH-pad && z<=l.bounds.maxZ+BANK_REACH+pad);
  // Signed distance to the nearest shoreline (+ inside), and that lake.
  function locate(x,z,pad=0) {
    let best=null,s=-Infinity;
    for(const lake of near(x,z,pad)) {
      const v=sdfAt(lake,x,z);
      if(v>s){s=v;best=lake;}
    }
    return best ? {lake:best,s} : null;
  }
  // Grading room: roads and the hero's root plate keep their own surface.
  function room(x,z) {
    let r=1;
    if(road) {
      const e=road.edgeDistanceAt ? road.edgeDistanceAt(x,z) : road.sample(x,z).edgeDistance;
      r=smooth(.4,2.2,e);
    }
    if(protect) {
      const d=Math.hypot(x-protect.x,z-protect.z);
      r*=smooth(protect.radius,protect.radius+protect.feather,d);
    }
    return r;
  }
  // Resolve each level from the natural smooth ground along its shoreline.
  function resolveLevels(elevationAt) {
    for(const lake of lakes) {
      if(Number.isFinite(lake.level)) continue;
      let low=Infinity;
      for(let i=0;i<lake.shore.length;i+=2) low=Math.min(low,elevationAt(...lake.shore[i]));
      lake.level=low-.10;
    }
  }
  // Terrain hook. `natural` is the smooth landform height, `micro` the
  // small-scale relief on top of it. Returns null away from any lake.
  function shape(x,z,natural,micro) {
    const hit=locate(x,z);
    if(!hit || hit.s<-BANK_REACH) return null;
    const {lake,s}=hit,level=lake.level;
    const w=room(x,z);
    if(w<=0) return null;
    if(lake.doc.fitted) {
      // Already carved by the fitted earthwork: report wetness and shore
      // material only. Bog pools have peat banks, not beaches.
      const y=natural+micro, D=level-y;
      const band=1-smooth(.4,1.6,Math.abs(s));
      const beach=band>0 && lake.kind!=='pool' ? band*(lake.doc.beachAt?.(x,z) ?? 0) : 0;
      return {y,s,lake,submerged:w*smooth(0,.6,D),beach:w*beach,wet:w*(s>=0 ? 1 : 1-smooth(.05,1.2,-s)),room:w};
    }
    const p=lakeProfile(lake,x,z);
    let y,submerged=0,beach=0,wet=0;
    if(s>=0) {
      const D=basinDepth(lake,p,s);
      // Soft sediment smooths the floor; a low swell of old relief remains.
      const bed=.07*(lakeNoise(x*.35,z*.35,lake.seed+23)-.5)*smooth(.3,2.5,s)+
        .03*(lakeNoise(x*1.3,z*1.3,lake.seed+29)-.5)*smooth(.2,1,s);
      y=level-D+bed+micro*(.35-.25*smooth(0,2,D));
      submerged=smooth(.0,.6,D);
      beach=(1-p.steep)*(1-smooth(.06,.32,D));
    } else {
      const u=-s,t=u/p.bankWidth;
      const n=natural+micro;
      const minBank=Math.min(.28,.05+.06*u);
      const keep=.35+.65*smooth(0,1,t);
      if(t<1) {
        const delta=Math.max(natural-level,minBank);
        // A steep cut rises at once; a beach eases out of the water.
        const fSteep=1-(1-t)*(1-t), fGentle=t*t*(3-2*t)*.6+t*.4;
        y=level+delta*(fGentle+(fSteep-fGentle)*p.steep)+micro*keep;
      } else {
        y=n+Math.max(0,level+minBank-n)*(1-smooth(1,2.4,t));
      }
      beach=.6*(1-p.steep)*(1-smooth(.1,.5+.4*(1-p.steep),u));
      wet=1-smooth(.05,1.2,u);
    }
    const natY=natural+micro;
    return {y:natY+w*(y-natY),s,lake,submerged:w*submerged,beach:w*beach,wet:w*wet,room:w};
  }
  // Shore refinement: fine faces across the waterline and bank, coarser
  // over the shelf and the open water.
  function targetEdge(x,z) {
    const hit=locate(x,z);
    if(!hit || hit.s<-BANK_REACH-1) return Infinity;
    const s=hit.s;
    if(s<-4) return .7;
    if(s<3) return .32;
    if(s<7) return .55;
    return .9;
  }
  // Planting, props and paths: footprint (x,z,r) overlaps the water or its
  // immediate wet bank.
  function intersects(x,z,r=0,bank=.6) {
    const hit=locate(x,z,r);
    return !!hit && hit.s>-(r+bank);
  }
  function inspectLakes() {
    return lakes.map(l=>({id:l.id,kind:l.kind,...(l.body ? {body:l.body} : {}),optics:l.optics,outline:l.shore.map(p=>[p[0],p[1]]),level:l.level,maxDepth:l.maxDepth,
      bounds:{...l.bounds},area:l.area}));
  }
  // GPU layout (f32): [count, 0, 0, 0], per lake 12 floats
  // [level, x0, z0, cell, nx, nz, offset, maxDepth, sMax, seed&0xffff, bankReach, optics], then the
  // grids; optics is the WATER_OPTICS index (0 humic, 1 clear, 2 bogpool).
  function pack() {
    const header=Math.max(4+12*LAKE_LIMITS.maxLakes,4+12*lakes.length);
    let total=header;
    for(const l of lakes) total+=l.grid.sdf.length;
    const data=new Float32Array(total);
    data[0]=lakes.length;
    let offset=header;
    lakes.forEach((l,i)=>{
      const g=l.grid,b=4+12*i;
      data.set([l.level,g.x0,g.z0,g.cell,g.nx,g.nz,offset,l.maxDepth,l.sMax,(l.seed>>>0)%65536,BANK_REACH,WATER_OPTICS.indexOf(l.optics)],b);
      data.set(g.sdf,offset);offset+=g.sdf.length;
    });
    return data;
  }
  // Soil moisture from the field alone (before triangulation): 1 in the
  // water, a saturated strip a few decimetres above the level, then a
  // capillary fringe that fades within the bank. `heightAt` is optional
  // (the natural ground); without it the shore distance alone is used.
  function wetnessAt(x,z,heightAt=null) {
    const hit=locate(x,z);
    if(!hit || hit.s<-BANK_REACH) return 0;
    if(hit.s>=0) return 1;
    const u=-hit.s;
    let w=1-smooth(.15,3.2,u);
    if(heightAt) {
      const above=heightAt(x,z)-hit.lake.level;
      w=Math.max(w*(1-smooth(.25,1.1,above)),1-smooth(.03,.32,above));
    }
    return clamp(w);
  }
  function contains(x,z) {const hit=locate(x,z);return !!hit && hit.s>0;}
  return {lakes,locate,shape,room,targetEdge,intersects,resolveLevels,inspectLakes,pack,wetnessAt,contains,
    sdf:(x,z)=>locate(x,z)?.s ?? -Infinity};
}

export const NO_LAKES=new Float32Array(4+12*LAKE_LIMITS.maxLakes);

// Water surface mesh (12-float vertices like the ground): a grid over each
// lake clipped to the shoreline plus a margin hidden under the banks.
// The surface grid of one lake: cells of `step` metres whose highest corner
// is within SURFACE_SKIRT of the shoreline are drawn (the skirt meets the
// bank below the level; the bed hides the rest).
const SURFACE_SKIRT=1.2;
function surfaceGrid(lake) {
  const step=Math.max(.5,lake.grid.cell*2),{minX,minZ,maxX,maxZ}=lake.bounds;
  return {step,x0:minX-1.5,z0:minZ-1.5,nx:Math.ceil((maxX-minX+3)/step),nz:Math.ceil((maxZ-minZ+3)/step)};
}
function surfaceCell(lake,grid,i,j) {
  const {x0,z0,step}=grid,s=(a,b)=>sdfAt(lake,x0+a*step,z0+b*step);
  return Math.max(s(i,j),s(i+1,j),s(i,j+1),s(i+1,j+1))>=-SURFACE_SKIRT;
}
// The drawn surface over (x,z): the owning lake (largest signed distance, as
// lakeAt() in the shaders) when its surface grid covers the point, else null.
export function surfaceAt(field,x,z) {
  const hit=field?.locate(x,z);
  if(!hit || hit.s<-SURFACE_SKIRT-1) return null;
  const grid=surfaceGrid(hit.lake),i=Math.floor((x-grid.x0)/grid.step),j=Math.floor((z-grid.z0)/grid.step);
  if(i<0 || j<0 || i>=grid.nx || j>=grid.nz || !surfaceCell(hit.lake,grid,i,j)) return null;
  return hit;
}

export function lakeWaterMesh(field) {
  const vertices=[],indices=[];
  for(const lake of field.lakes) {
    const grid=surfaceGrid(lake),{step,x0,z0,nx,nz}=grid;
    const ids=new Int32Array((nx+1)*(nz+1)).fill(-1);
    const sAt=(i,j)=>sdfAt(lake,x0+i*step,z0+j*step);
    const vertex=(i,j)=>{
      const k=j*(nx+1)+i;
      if(ids[k]<0) {
        ids[k]=vertices.length/12;
        const x=x0+i*step,z=z0+j*step;
        vertices.push(x,lake.level,z,0,1,0,x,z,sAt(i,j),lake.index,0,20);
      }
      return ids[k];
    };
    for(let j=0;j<nz;j++)for(let i=0;i<nx;i++) {
      if(!surfaceCell(lake,grid,i,j)) continue;
      const a=vertex(i,j),b=vertex(i+1,j),c=vertex(i,j+1),d=vertex(i+1,j+1);
      indices.push(a,c,b,b,c,d);
    }
  }
  if(!indices.length) return null;
  return {vertices:Float32Array.from(vertices),indices:Uint32Array.from(indices)};
}

// The ?scene=lake fixture: a forest lake of about 25 x 24 m inside the
// stand south-west of the hero, clear of the default road.
export function exampleLakes() {
  const shape=[[8.5,0],[6,-8],[-.5,-11.3],[-8.5,-9.7],[-14.5,-5],[-16,2.5],[-12,10],[-5,13],[1.5,11],[4.5,6.5]];
  return {lakes:[{id:'tarn',outline:shape.map(([x,z])=>[x-14,z-12])}]};
}

// Shared WGSL: the packed lake field (bound as `lakes`) and value noise.
export const LAKE_WGSL=/* wgsl */ `
struct LakeHit { level:f32, s:f32, maxDepth:f32, index:i32 }
fn lakeSdf(i:u32,xz:vec2f)->f32 {
  let b=4u+12u*i;
  let cell=lakes[b+3u];
  let nx=u32(lakes[b+4u]); let nz=u32(lakes[b+5u]); let off=u32(lakes[b+6u]);
  let uv=(xz-vec2f(lakes[b+1u],lakes[b+2u]))/cell;
  if(any(uv<vec2f(0.0)) || uv.x>f32(nx-1u) || uv.y>f32(nz-1u)) {return -1000.0;}
  let ij=min(vec2u(floor(uv)),vec2u(nx-2u,nz-2u)); let f=uv-vec2f(ij);
  let k=off+ij.y*nx+ij.x;
  return mix(mix(lakes[k],lakes[k+1u],f.x),mix(lakes[k+nx],lakes[k+nx+1u],f.x),f.y);
}
fn lakeAt(xz:vec2f)->LakeHit {
  var hit=LakeHit(0.0,-1000.0,0.0,-1);
  let n=u32(lakes[0]);
  for(var i=0u;i<n;i++) {
    let s=lakeSdf(i,xz);
    if(s>hit.s) {hit=LakeHit(lakes[4u+12u*i],s,lakes[4u+12u*i+7u],i32(i));}
  }
  return hit;
}
// Optics preset of lake i: 0 humic, 1 clear, 2 bogpool (WATER_OPTICS).
fn lakeOptics(i:i32)->u32 { return u32(lakes[4u+12u*u32(max(i,0))+11u]+.5); }
fn lakeHash(p:vec2f)->f32 {
  let q=fract(p*vec2f(.1031,.1030));
  let r=q+dot(q,q.yx+33.33);
  return fract((r.x+r.y)*r.x);
}
fn lakeNoise(p:vec2f)->f32 {
  let i=floor(p); let f=fract(p); let u=f*f*(3.0-2.0*f);
  return mix(mix(lakeHash(i),lakeHash(i+vec2f(1,0)),u.x),mix(lakeHash(i+vec2f(0,1)),lakeHash(i+vec2f(1,1)),u.x),u.y);
}`;

